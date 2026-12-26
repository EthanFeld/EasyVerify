`default_nettype none
`include "dimensions.vh"
// Two ordinary TT wrappers are the entire serial PHY. Each accepts its
// firmware from a small boot ROM through the public byte loader.
module serial_engine #(parameter integer TX=0) (
    input wire clk, rst_n, start, rx, input wire [7:0] payload,
    output wire tx, idle, bad, finish, output wire [7:0] received
);
    `include "serial.vh"
    localparam integer BYTES=TX ? TX_BYTES : RX_BYTES;
    localparam LOAD=0, IDLE=1, RUN=2, WAIT_DONE=3, READ=4;
    reg [2:0] state, phase;
    reg [7:0] address, saved;
    wire [7:0] value, oe, reply;
    wire [31:0] word_data=program_word(TX,address[7:2]);
    wire [7:0] byte_data=word_data[{address[1:0],3'b0}+:8];
    wire request=(state==LOAD || state==RUN) && phase>=1 && phase<=3;
    reg fail;
    tt_um_easyverify chip(.clk(clk),.ena(1'b1),.rst_n(rst_n),
        .ui_in(state==LOAD ? byte_data : saved),.uo_out(reply),
        .uio_in({request,state==LOAD ? 2'b01 : 2'b10,state!=READ,2'b00,rx,1'b0}),
        .uio_out(value),.uio_oe(oe));
    assign idle=state==IDLE && reply[4] && !reply[3];
    assign bad=fail;
    assign finish=state==READ;
    assign tx=!oe[0] || value[0];
    for (genvar i=0;i<8;i=i+1) begin : reverse
        assign received[i]=reply[7-i];
    end
    always @(posedge clk) begin
        if (!rst_n) begin
            state<=LOAD; address<=0; phase<=0; saved<=0; fail<=0;
        end else case(state)
            LOAD,RUN: begin
                if (phase<6) phase<=phase+1'b1;
                else begin
                    phase<=0;
                    if (state==RUN) state<=WAIT_DONE;
                    else if (address==BYTES-1) state<=IDLE;
                    else address<=address+1'b1;
                end
            end
            IDLE: if (start && idle) begin saved<=payload; state<=RUN; end
            WAIT_DONE: if (reply[6]) begin fail<=reply[5]; state<=READ; end
            READ: state<=IDLE;
            default: state<=LOAD;
        endcase
    end
endmodule

module tang_cluster(input wire clk27, uart_rx, output wire uart_tx, output wire [5:0] led_n);
    reg [7:0] startup=0;
    always @(posedge clk27) startup<={startup[6:0],1'b1};
    wire reset_n=&startup;
    reg [2:0] sync;
    always @(posedge clk27) sync<=reset_n ? {sync[1:0],uart_rx} : 3'b111;

    localparam LISTEN=0, RECEIVE=1, FEED=2, WAIT_RESULT=3, WRITE=4, DRAIN=5;
    reg [2:0] state;
    wire rx_idle, tx_idle, rx_bad, tx_bad, rx_done, tx_done;
    wire [7:0] rx_byte;
    reg [79:0] packet;
    reg [3:0] bytes_left;
    // Only the falling edge starts the listener. Firmware checks the start
    // and stop centers, samples each data bit and creates every TX pulse.
    wire launch=state==LISTEN && sync[2:1]==2'b10 && rx_idle && tx_idle;
    serial_engine listener(.clk(clk27),.rst_n(reset_n),.start(launch),.rx(uart_rx),
        .payload(8'b0),.idle(rx_idle),.bad(rx_bad),.finish(rx_done),.received(rx_byte),.tx());
    serial_engine #(.TX(1)) sender(.clk(clk27),.rst_n(reset_n),.start(state==WRITE),
        .rx(1'b1),.payload(packet[7:0]),.idle(tx_idle),.bad(tx_bad),.finish(tx_done),
        .received(),.tx(uart_tx));

    // Independent group handshakes on one shared board clock. The repeated
    // FF command deliberately delays group 1 until the arrival deadline.
    localparam integer L=1<<`EV_DEPTH;
    reg [7:0] token;
    reg [7:0] rotated[0:1];
    reg [3:0] sent[0:1];
    reg [15:0] cycles;
    reg last_ff, inject;
    reg [3:0] recovery;
    wire [1:0] ready, valid, trip;
    wire done, fault, unavailable, timeout;
    wire [7:0] answer, tag, cause;
    for (genvar g=0;g<2;g=g+1) begin : groups
        assign valid[g]=state==FEED && sent[g]<8 && (!inject || g==0 || cycles>=500);
        always @(posedge clk27) begin
            if (!reset_n || state==LISTEN) sent[g]<=0;
            else if (state==RECEIVE && rx_done) rotated[g]<=rx_byte;
            else if (valid[g] && ready[g]) begin
                sent[g]<=sent[g]+1'b1;
                rotated[g]<={rotated[g][0],rotated[g][7:1]};
            end
        end
    end
    wire running=reset_n && recovery==0;
    ev_forest #(.LOG_GROUPS(1),.SEQ(8),.EXTRA(0),.SKEW_LIMIT(32)) fabric (
        .clocks({2{clk27}}),.resets_n({2{running}}),.clk(clk27),.rst_n(running),
        .in_valid(valid),.in_ready(ready),.trip(trip),.cause(cause),
        .votes({rotated[1][4+:L],rotated[0][0+:L]}),.ready(state==WAIT_RESULT),
        .valid(done),.fault(fault),.unavailable(unavailable),.timeout(timeout),
        .data(answer),.tag(tag));
    wire complete=(state==WAIT_RESULT && done) || ((state==FEED || state==WAIT_RESULT) &&
                  (unavailable || cycles==16'hffff));
    wire [7:0] status=timeout ? 8'he1 : unavailable ? 8'he2 : !done ? 8'he3 : 8'hac;
    wire [71:0] body={status,cycles,done ? answer : 8'd0,token,done ? tag : 8'hff,
                     (L==4 ? 8'h42 : 8'h41),16'h5645};
    wire [7:0] checksum=body[7:0]^body[15:8]^body[23:16]^body[31:24]^body[39:32]^
                        body[47:40]^body[55:48]^body[63:56]^body[71:64];
    reg [5:0] lights;
    assign led_n=~lights;
    always @(posedge clk27) begin
        if (!reset_n) begin
            state<=LISTEN; token<=0; cycles<=0; packet<=0; bytes_left<=0;
            last_ff<=0; inject<=0; recovery<=0; lights<=0;
        end else begin
            if (recovery!=0) recovery<=recovery-1'b1;
            if (state==FEED || state==WAIT_RESULT) cycles<=cycles+1'b1;
            if (complete) begin
                packet<={checksum,body}; bytes_left<=10; state<=WRITE;
                lights<={timeout,done,answer[3:0]};
                if (!done) recovery<=8;
            end else case(state)
                LISTEN: if (launch) state<=RECEIVE;
                RECEIVE: if (rx_done) begin
                    if (rx_bad) state<=LISTEN;
                    else begin
                        token<=rx_byte; inject<=last_ff && rx_byte==8'hff;
                        last_ff<=rx_byte==8'hff && !last_ff; cycles<=0; state<=FEED;
                    end
                end
                FEED: if (sent[0]==8 && sent[1]==8) state<=WAIT_RESULT;
                WAIT_RESULT: state<=WAIT_RESULT;
                WRITE: if (tx_idle) state<=DRAIN;
                DRAIN: if (tx_done) begin
                    packet<=packet>>8; bytes_left<=bytes_left-1'b1;
                    state<=bytes_left==1 ? LISTEN : WRITE;
                end
                default: state<=LISTEN;
            endcase
        end
    end
endmodule
`default_nettype wire
