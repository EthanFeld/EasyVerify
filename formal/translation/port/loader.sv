`default_nettype none
// Observe the wrapper after Yosys has flattened both real ev_core instances.
// All host pins and pre-edge state are free. No memory or core substitutes.
module loader(
    input wire clk, rst_n, ena,
    input wire [7:0] ui_in, uio_in,
    output wire [7:0] uo_out,
    output wire [1:0] phase,
    output wire [6:0] words,
    output wire [23:0] staging,
    output wire [31:0] a_data,
    output wire [5:0] a_addr,
    output wire a_write, a_start, a_reset_n, request,
    output wire clear_seen, push_seen, write_seen, run_seen,
    output wire controls_ok, state_ok
);
    wire [4:0] meta, synced;
    wire [5:0] furthest;
    wire [2:0] span;
    wire [7:0] a_tx;
    wire paired, burst, echo, ends_in_halt, load_error, ready;
    wire a_running, a_chain, b_running, b_write, b_start, b_reset_n;
    tt_um_easyverify dut (
        .\lane_a.wr (a_write), .\lane_a.wr_data (a_data), .\lane_a.wr_addr (a_addr),
        .\lane_a.start (a_start), .\lane_a.rst_n (a_reset_n), .\lane_a.tx (a_tx),
        .\lane_a.running (a_running), .\lane_a.chain (a_chain),
        .\lane_b.running (b_running), .\lane_b.wr (b_write),
        .\lane_b.start (b_start), .\lane_b.rst_n (b_reset_n),
        .uio_out(), .uio_oe(), .*
    );

    wire active = rst_n && ena;
    wire strobe = synced[4] && !echo;
    wire [1:0] op = uio_in[6:5];
    wire clear = strobe && op==0;
    wire push = strobe && op==1 && !a_running && !load_error;
    wire launch = strobe && op==2 && !a_running;
    wire abort = strobe && op==3;
    wire mode_change = clear && (ui_in==8'ha5 || ui_in==8'hb0 || ui_in==8'hb1);
    wire scope = active && !paired && !burst && !b_running && words<=64 && !mode_change;

    // Independent field checks at the final PUSH. A forward branch can
    // reference an as yet unwritten word. RUN must wait for the target.
    wire [31:0] word = {ui_in,staging};
    wire [1:0] kind = word[31:30];
    wire repeats = word[12:9]!=0;
    wire [2:0] distance = word[15:13];
    wire legal = kind==0 ? word[18:16]<=4 && (distance==0 || (repeats && distance<=span)) :
        kind==1 ? (word & 32'h07ff0000)==0 :
        kind==2 ? (word & 32'h07ffffc0)==0 : word==32'hc0000000;
    wire accept = push && words<64;
    wire complete = accept && phase==3;
    wire executable = !load_error && phase==0 && ends_in_halt && furthest<words;
    wire ports = request==strobe && ready==executable &&
        a_reset_n==!(clear || abort) && !a_chain && a_tx==ui_in &&
        a_start==(launch && executable) && a_write==(complete && legal) &&
        (!a_write || (a_addr==words[5:0] && a_data==word)) &&
        !b_write && !b_start && !b_reset_n &&
        (!uio_in[4] || uo_out[4:0]=={executable,load_error,echo,phase});
    assign controls_ok = !active ? (!a_reset_n && !b_reset_n) : !scope || ports;

    // Next staging bytes, independently indexed from the previous ones.
    // After three accepts, the fourth word uses the newest host byte as MSB.
    wire reset_image = !active || clear;
    wire [23:0] shifted;
    assign shifted[7:0]=staging[15:8];
    assign shifted[15:8]=staging[23:16];
    assign shifted[23:16]=ui_in;
    wire [2:0] following_span = kind>=2 || (kind==0 && repeats) ? 0 :
        span==7 ? 7 : span+1'b1;
    wire fail = load_error || (push && words==64) ||
        (complete && !legal) || (launch && !executable);
    reg check;
    reg [23:0] saved;
    reg [1:0] offset;
    reg [6:0] size;
    reg [5:0] target;
    reg [2:0] history;
    reg err, halt;
    reg [10:0] pipeline;
    always @(posedge clk) begin
        check<=!active || scope;
        pipeline<=active ? {uio_in[7],uio_in[3:0],meta,synced[4]} : 0;
        saved<=reset_image ? 0 : accept ? shifted : staging;
        offset<=reset_image ? 0 : phase+accept;
        size<=reset_image ? 0 : words+complete;
        target<=reset_image ? 0 :
            complete && kind==2 && word[5:0]>furthest ? word[5:0] : furthest;
        history<=reset_image ? 0 : complete ? following_span : span;
        err<=!reset_image && fail;
        halt<=!reset_image && (complete ? kind==3 : ends_in_halt);
    end
    assign state_ok = !check || (
        {meta,synced,echo}==pipeline && !paired && !burst && !b_running &&
        staging==saved && phase==offset && words==size &&
        furthest==target && span==history && load_error==err && ends_in_halt==halt);

    // Nonvacuity witnesses for the scoped combinational checks.
    assign clear_seen = scope && clear && words!=0 && !a_reset_n;
    assign push_seen = scope && accept && phase==1 && ui_in!=staging[23:16];
    assign write_seen = scope && a_write && a_addr==63 && a_data==32'hc0000000;
    assign run_seen = scope && a_start && words==64 && a_tx==8'h5a;
endmodule
`default_nettype wire
