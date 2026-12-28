"""Run upstream Python protocol decoders over a sample stream, or use sigrok-cli."""
import argparse
import bisect
import importlib
import json
import os
import re
import subprocess
import sys
import types
from pathlib import Path


class EndOfTrace(BaseException):
    pass


class Host:
    """Subset of the sigrokdecode v3 host API. No protocol knowledge."""
    def has_channel(self, ch):
        return ch < len(self.mapping) and self.mapping[ch] is not None

    def register(self, kind, *args, **kwargs):
        return kind

    def put(self, ss, es, kind, data):
        if kind == srd.OUTPUT_PYTHON and self.next_pd is not None:
            self.next_pd.decode(ss, es, data)
        if kind == srd.OUTPUT_ANN and self.next_pd is None:
            name = self.annotations[data[0]][0]
            self.events.append([ss, es, name, str(data[1][0])])

    def wait(self, conds=None):
        # A level can match immediately on the next sample. Other changes
        # in the predicate occur only at input edges or skip deadlines.
        if not isinstance(conds, list):
            conds = [conds or {}]
        start = self.samplenum
        when = [max(0, start)+int(c['skip']) if 'skip' in c else None for c in conds]
        pos = start + 1
        if start >= 0 and any(t == start for t in when):
            pos = start
        while pos < self.limit:
            self.budget -= 1
            if self.budget < 0:
                raise RuntimeError('wait budget exceeded')
            i = bisect.bisect_right(self.times, pos)-1
            cur = self.levels[i]
            prev = self.levels[i-1] if i > 0 and pos == self.times[i] else cur

            def ok(c, deadline):
                if deadline is not None and pos < deadline:
                    return False
                for ch, kind in c.items():
                    if ch == 'skip':
                        continue
                    before, after = prev[ch], cur[ch]
                    if not {'e': before != after, 'n': before == after,
                            'r': before < after, 'f': before > after,
                            'h': after == 1, 'l': after == 0}[kind]:
                        return False
                return True
            self.matched = tuple(ok(c, d) for c, d in zip(conds, when))
            if any(self.matched):
                self.samplenum = pos
                return cur
            targets = [t for t in when if t is not None and t > pos]
            targets.append(self.times[i+1] if i+1 < len(self.times) else self.limit)
            if any('n' in c.values() for c in conds) and cur != prev:
                targets.append(pos+1)
            pos = min(targets)
        raise EndOfTrace()


srd = types.ModuleType('sigrokdecode')
srd.Decoder = Host
srd.OUTPUT_ANN, srd.OUTPUT_PYTHON, srd.OUTPUT_BINARY, srd.OUTPUT_META = range(4)
srd.OUTPUT_LOGIC = 4
srd.SRD_CONF_SAMPLERATE = 10000


def decode(trace):
    stages = []
    for pd in trace['stack']:
        mod = importlib.import_module(pd + '.pd')
        inst = mod.Decoder()
        if inst.id != pd:
            raise ValueError('unexpected decoder ID ' + inst.id)
        defaults = {o['id']: o.get('default') for o in getattr(mod.Decoder, 'options', ())}
        opts = trace.get('options', {}).get(pd, {})
        if set(opts)-set(defaults):
            raise ValueError('unknown options for ' + pd + ': ' + repr(opts))
        inst.options = {**defaults, **opts}
        inst.events = []
        inst.samplenum = -1
        inst.budget = 200000
        inst.mapping = trace['map']
        inst.next_pd = None
        if stages:
            if not set(stages[-1].outputs).intersection(inst.inputs):
                raise ValueError('invalid decoder stack')
            stages[-1].next_pd = inst
        stages.append(inst)
    raw = stages[0]
    channels = list(getattr(type(raw), 'channels', ())) + list(getattr(type(raw), 'optional_channels', ()))
    if len(raw.mapping) > len(channels) or len(raw.mapping) < len(getattr(type(raw), 'channels', ())):
        raise ValueError('channel count ' + repr(channels))
    raw.mapping = list(raw.mapping) + [None]*(len(channels)-len(raw.mapping))
    for pd in reversed(stages):
        if hasattr(pd, 'metadata'):
            pd.metadata(srd.SRD_CONF_SAMPLERATE, trace['rate'])
        pd.start()
    raw.limit = trace['cycles']
    raw.times = [t for t, _ in trace['edges']]
    raw.levels = [tuple(255 if p is None else v >> p & 1 for p in raw.mapping)
                  for _, v in trace['edges']]
    try:
        raw.decode()
    except EndOfTrace:
        pass
    for pd in stages:
        if hasattr(pd, 'end') and callable(pd.end):
            pd.end()
    return stages[-1].events


def native(trace, root):
    # The native binary input consists of one sample per byte.
    first = importlib.import_module(trace['stack'][0]+'.pd').Decoder
    channels = list(getattr(first, 'channels', ())) + list(getattr(first, 'optional_channels', ()))
    cmd = ['sigrok-cli', '-i', '-', '-I', 'binary:numchannels=8:samplerate='+str(trace['rate'])]
    decoders = []
    for i, pd in enumerate(trace['stack']):
        cfg = [pd]
        if i == 0:
            cfg += [ch['id']+'='+str(pin) for ch, pin in zip(channels, trace['map']) if pin is not None]
        cfg += [k+'='+str(v) for k, v in trace.get('options', {}).get(pd, {}).items()]
        decoders.append(':'.join(cfg))
    cmd += ['-P', ','.join(decoders), '-A', trace['id']]
    samples = bytearray(trace['cycles'])
    for i, (t, val) in enumerate(trace['edges']):
        end = trace['edges'][i+1][0] if i+1 < len(trace['edges']) else len(samples)
        samples[t:end] = bytes([val])*(end-t)
    env = dict(os.environ, SIGROKDECODE_DIR=str(root))
    env.pop('SIGROKDECODE_PATH', None)
    res = subprocess.run(cmd, input=samples, capture_output=True, timeout=15, env=env)
    if res.returncode or re.search(rb'traceback|uncaught exception', res.stderr, re.I):
        raise ValueError(res.stderr.decode(errors='replace')[:500])
    return [[None, None, 'cli', l.split(': ', 1)[-1]] for l in
            res.stdout.decode(errors='replace').splitlines() if l]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('root', type=Path)
    parser.add_argument('input', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--native', action='store_true')
    args = parser.parse_args()
    sys.path.insert(0, str(args.root.resolve()))
    sys.modules['sigrokdecode'] = srd
    rows = []
    for trace in json.loads(args.input.read_text(encoding='utf8')):
        def run(data):
            return native(data, args.root.resolve()) if args.native else decode(data)
        try:
            events = run(trace)
            hit = [e for e in events if re.search(trace['expect'], e[-1], re.I)]
            for pattern in trace.get('required', []):
                if not any(re.search(pattern, e[-1], re.I) for e in events):
                    raise ValueError('missing annotation ' + pattern)
            for pattern in trace.get('forbid', []):
                if any(re.search(pattern, e[-1], re.I) for e in events):
                    raise ValueError('unexpected annotation ' + pattern)
            quiet = run({**trace, 'edges': trace['edges'][:1]})
            if any(re.search(trace['expect'], e[-1], re.I) for e in quiet):
                raise ValueError('idle trace also satisfies the oracle')
            rows.append(dict(id=trace['id'], ok=bool(hit), hit=hit[:1], events=events))
        except Exception as exc:
            rows.append(dict(id=trace['id'], ok=False, error=repr(exc)))
    args.output.write_text(json.dumps(rows, indent=2)+'\n', encoding='utf8')


if __name__ == '__main__':
    main()
