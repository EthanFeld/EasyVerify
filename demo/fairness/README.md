# 64 clients, one wire

Save [index.html](index.html) and open it directly in a browser. It works
offline, including on a phone. The page simulates the [64-client grant
tree](../../cluster/route) and its [service proof](../../cluster/route/formal).

## Try three experiments

1. **Wait for the last possible slot.** The page starts with 63 accepted
   slots and all clients requesting. Click **Accept 1 slot**. Client 63
   wins under rotating priority and takes its 64th consecutive miss under
   frozen priority. **Last chance** restores this example.
2. **Give away an idle client's turn.** Click **Restart**, **Rotating**
   and **Sparse**. At priority 0 the grant reaches client 2. An amber
   segment marks the fallback. Toggle client 0 to reclaim its turn.
   Each fork shows the priority bit and the actual direction taken.
3. **Change demand.** Set the watch and start priority, then click **Run**.
   Toggle requests as slots advance. **None** produces idle slots that
   still count. **Pause** stops both schedules. The route diagram previews
   the next slot. The histories show accepted slots only.

Changing the watch or start priority clears both histories. Request edits
apply to the next accepted slot. Each accepted absence or win clears the
watched client's miss streak. The page counts wins since the last restart
and keeps the latest 64 slots for display.

## What the model checks

Each subtree sends an OR of all requests upward. Permission travels back
through the preferred nonempty subtree at each level. At height h the
preference is priority bit h−1. This selects the smallest unsigned
`client XOR priority` among active clients. At priority equal to its own
index, a persistent client has rank zero. Rotation visits every index
in 64 accepted slots, even as requests change. Freezing preserves exclusive
access but can starve a continuously active client forever.

This is an interactive logical model. The 97-tick slot timing comes from
the seven compiled firmware roles. Service assumes correct timing, wiring
and priority distribution, and continued rotation across reloads. Host
stalls can delay service indefinitely in wall-clock time. The UI continues
past the 64-row hardware burst boundary by modeling an uninterrupted
priority counter.

## Reproduce the checks

From the repository root, use Node 22 with no additional packages.

```sh
node demo/fairness/check.js
```

The check loads the actual page scripts, compiles the depth-six grant
tree and rechecks its machine-code and link contracts. It compares the
displayed path and winner against decoded grant outputs and independent
XOR ranking for all 64 priorities on 194 request masks. It also exercises
32,768 changing request vectors and the controls in a minimal mock DOM.
These finite checks complement the [temporal induction
run](../../cluster/route/formal). They do not check browser layout or
electrical behavior.
