`default_nettype none

// Load a complete image over the ordinary public host pins. No hierarchical
// writes, clock strobes from the peer, or changes to the tapeout design.
module ev_eth_codec #(parameter RX=0) (
    input  wire       clk, rst_n,
    input  wire [3:0] pins,
    output wire [3:0] drive,
    output wire       ready, fault
);
    `include "eth_rom.vh"
    localparam [1:0] CLEAR=0, PUSH=1, RUN=2, LIVE=3;
    reg [1:0] cmd;
    reg [7:0] index;
    reg request, waiting;
    wire [31:0] word_data = RX ? rx_rom(index[7:2]) : tx_rom(index[7:2]);
    wire [7:0] payload = cmd==PUSH ? word_data[index[1:0]*8 +: 8] : 8'h00;
    wire [7:0] status, value, oe;
    wire echo = status[2];
    assign ready = cmd==LIVE && status[7] && !fault;
    assign fault = status[6] || status[5] || status[3] ||
                   (cmd==LIVE && !status[7]);
    assign drive = value[3:0] & oe[3:0];
    tt_um_easyverify chip (
        .clk(clk), .rst_n(rst_n), .ena(1'b1), .ui_in(payload),
        .uio_in({request,cmd,1'b1,pins}), .uo_out(status),
        .uio_out(value), .uio_oe(oe)
    );
    always @(posedge clk) begin
        if (!rst_n) begin
            cmd<=CLEAR;
            index<=0;
            request<=0;
            waiting<=0;
        end else if (cmd!=LIVE && !fault) begin
            if (!waiting) begin
                request<=1;
                if (echo) begin
                    request<=0;
                    waiting<=1;
                end
            end else if (!echo) begin
                waiting<=0;
                case (cmd)
                    CLEAR: cmd<=PUSH;
                    PUSH: if (index==(RX ? RX_LAST : TX_LAST)) cmd<=RUN;
                          else index<=index+1'b1;
                    RUN: cmd<=LIVE;
                    default: cmd<=CLEAR;
                endcase
            end
        end
    end
endmodule

// Two independent packet slots. Reserve a slot on the first provisional
// byte. If both are occupied, discard the whole incoming frame, even if a
// slot becomes free later. Never overwrite unread data or publish bad FCS.
module ev_eth_buffer (
    input  wire        clk, rst_n,
    input  wire        tentative,
    input  wire [7:0]  octet,
    input  wire        good, bad,
    input  wire [2:0]  reason,
    output wire        rx_good, rx_bad,
    output wire [2:0]  rx_reason,
    input  wire        rx_ready,
    output wire        rx_valid, rx_first, rx_last,
    output wire [10:0] rx_length,
    output reg  [7:0]  rx_data
);
    reg [7:0] mem[0:4095];
    reg [10:0] sizes[0:1];
    reg [10:0] wr_pos, rd_pos;
    reg wr_slot, rd_slot, drop, loaded;
    reg [1:0] used;
    assign rx_length = sizes[rd_slot];
    assign rx_valid = loaded;
    assign rx_first = loaded && rd_pos==0;
    assign rx_last = loaded && rd_pos+11'd1==rx_length;
    wire pop = rx_ready && rx_last;
    wire skip = wr_pos==0 ? (used==2 && !pop) : drop;
    assign rx_good = good && !drop;
    assign rx_bad = bad || (good && drop);
    assign rx_reason = good && drop ? 3'd7 : reason;

    // One synchronous read port with a held output during backpressure.
    wire advance = loaded && rx_ready;
    wire [10:0] fetch = advance ? rd_pos+11'd1 : rd_pos;
    always @(posedge clk) begin
        if (tentative && !skip) mem[{wr_slot,wr_pos}]<=octet;
        if (used!=0 && !pop) rx_data<=mem[{rd_slot,fetch}];
        if (!rst_n) begin
            used<=0;
            wr_slot<=0;
            rd_slot<=0;
            wr_pos<=0;
            rd_pos<=0;
            drop<=0;
            loaded<=0;
        end else begin
            if (tentative) begin
                drop<=skip;
                wr_pos<=wr_pos+11'd1;
            end
            if (good || bad) begin
                wr_pos<=0;
                drop<=0;
            end
            if (rx_good) begin
                sizes[wr_slot]<=wr_pos;
                wr_slot<=!wr_slot;
            end
            loaded<=used!=0 && !pop;
            if (pop) begin
                rd_slot<=!rd_slot;
                rd_pos<=0;
            end else rd_pos<=fetch;
            case ({rx_good,pop})
                2'b10: used<=used+1'b1;
                2'b01: used<=used-1'b1;
                default: used<=used;
            endcase
        end
    end
endmodule

// 60 MHz full-duplex digital link. Each pair is 01 positive, 10 negative,
// 00 quiet, 11 invalid. Requires a separate, qualified analog front end.
module ev_eth_link #(
    parameter integer NLP_TICKS=960000,
    parameter integer LOSS_TICKS=6000000
) (
    input  wire        clk, rst_n,
    input  wire [1:0]  rx_pair,
    output wire [1:0]  tx_pair,
    output wire        ready, fault, link_up,
    input  wire [7:0]  tx_data,
    input  wire        tx_valid, tx_last,
    output wire        tx_ready, tx_error,
    output wire [7:0]  rx_data,
    output wire        rx_valid, rx_first, rx_last,
    output wire [10:0] rx_length,
    input  wire        rx_ready,
    output wire        rx_good, rx_bad,
    output wire [2:0]  rx_reason
);
    wire [3:0] tx_drive, rx_drive;
    wire tx_live, rx_live, tx_fault, rx_fault;
    assign fault = tx_fault || rx_fault;
    assign ready = rst_n && tx_live && rx_live;

    wire tx_bit, tx_active, tx_busy;
    localparam integer IDLE_WIDTH=$clog2(NLP_TICKS);
    reg [IDLE_WIDTH-1:0] idle;
    wire [31:0] idle_ticks = {{(32-IDLE_WIDTH){1'b0}},idle};
    reg [6:0] guard;
    wire pulse = guard>96;
    // One positive bit time, followed by a quiet guard. A coincident
    // accepted frame takes priority over starting a new link pulse.
    always @(posedge clk) begin
        if (!ready || tx_busy || (tx_valid && tx_ready)) begin
            idle<=0;
            guard<=0;
        end else begin
            if (guard!=0) guard<=guard-1'b1;
            if (idle_ticks==NLP_TICKS-1) begin
                idle<=0;
                guard<=102;
            end else idle<=idle+1'b1;
        end
    end
    ev_eth_tx mac_tx (
        .clk(clk), .rst_n(ready), .enable(guard==0), .tx_data(tx_data),
        .tx_valid(tx_valid), .tx_last(tx_last), .tx_ready(tx_ready),
        .tx_error(tx_error), .bit_valid(tx_active), .bit_data(tx_bit), .busy(tx_busy)
    );
    ev_eth_codec encoder (
        .clk(clk), .rst_n(rst_n), .pins({tx_active,tx_bit,2'b00}),
        .drive(tx_drive), .ready(tx_live), .fault(tx_fault)
    );
    assign tx_pair = !ready ? 2'b00 : pulse ? 2'b01 : tx_drive[1:0];

    // Synchronize the qualified external pair once before fanout. Require
    // quiet after a carrier drop so even a chopped packet cannot strand
    // the program in its rearm path. Match the wrapper's two input stages
    // for the run-length monitor. It supplies no bits or clock to the CPU.
    (* ASYNC_REG = "TRUE" *) reg [1:0] meta, sampled;
    reg [1:0] stage, line, prev;
    reg [3:0] quiet;
    wire [1:0] input_pair = ready && quiet==0 ? sampled : 2'b00;
    always @(posedge clk) begin
        if (!ready) begin
            meta<=0;
            sampled<=0;
            quiet<=0;
            stage<=0;
            line<=0;
        end else begin
            meta<=rx_pair;
            sampled<=meta;
            stage<=input_pair;
            line<=stage;
            if (stage!=0 && sampled==0) quiet<=12;
            else if (quiet!=0) quiet<=sampled==0 ? quiet-1'b1 : 4'd12;
        end
    end
    ev_eth_codec #(.RX(1)) decoder (
        .clk(clk), .rst_n(rst_n), .pins({2'b00,|input_pair,input_pair[0]}),
        .drive(rx_drive), .ready(rx_live), .fault(rx_fault)
    );

    reg [4:0] duration;
    reg changed, invalid, parked;
    wire tail = rx_drive[3:2]==2'b01;
    wire strobe = rx_drive[3] && line!=0;
    wire ending = prev!=0 && line==0;
    wire nlp = ending && !changed && !invalid && prev==1 &&
               duration>=4 && duration<=8;
    wire code_error = invalid || prev!=1 || duration<12 || duration>20 ||
                      !(parked || tail);
    always @(posedge clk) begin
        if (!ready || line==0) begin
            prev<=0;
            duration<=0;
            changed<=0;
            invalid<=0;
            parked<=0;
        end else begin
            prev<=line;
            if (line!=prev) begin
                duration<=1;
                if (prev!=0) begin
                    changed<=1;
                    if (duration<2 || duration>7 || parked || tail) invalid<=1;
                end
            end else if (duration!=31) duration<=duration+1'b1;
            if (line==3) invalid<=1;
            if (tail) parked<=1;
        end
    end

    wire [7:0] octet;
    wire tentative, good, bad;
    wire [2:0] reason;
    ev_eth_rx mac_rx (
        .clk(clk), .rst_n(ready), .bit_valid(strobe), .bit_data(rx_drive[2]),
        .frame_end(ending && !nlp), .code_error(ending && !nlp && code_error),
        .rx_data(octet), .rx_valid(tentative), .rx_first(), .rx_good(good),
        .rx_bad(bad), .rx_reason(reason), .rx_length()
    );
    ev_eth_buffer fifo (
        .clk(clk), .rst_n(ready), .tentative(tentative), .octet(octet),
        .good(good), .bad(bad), .reason(reason), .rx_ready(rx_ready),
        .rx_good(rx_good), .rx_bad(rx_bad), .rx_reason(rx_reason),
        .rx_data(rx_data), .rx_valid(rx_valid), .rx_first(rx_first),
        .rx_last(rx_last), .rx_length(rx_length)
    );

    // Advisory activity indicator. A good frame, or three suitably spaced
    // single pulses, establishes activity. No negotiation or traffic gating.
    localparam integer AGE_WIDTH=$clog2(LOSS_TICKS);
    reg [AGE_WIDTH-1:0] age;
    wire [31:0] age_ticks = {{(32-AGE_WIDTH){1'b0}},age};
    reg [1:0] pulses;
    assign link_up = pulses==3;
    always @(posedge clk) begin
        if (!ready) begin
            age<=0;
            pulses<=0;
        end else if (good) begin
            age<=0;
            pulses<=3;
        end else if (nlp && (pulses==0 || age_ticks>=NLP_TICKS/2-1)) begin
            age<=0;
            if (age_ticks>=NLP_TICKS*3/2 && !link_up) pulses<=1;
            else if (!link_up) pulses<=pulses+1'b1;
        end else if (age_ticks==LOSS_TICKS-1) pulses<=0;
        else age<=age+1'b1;
    end
endmodule
`default_nettype wire
