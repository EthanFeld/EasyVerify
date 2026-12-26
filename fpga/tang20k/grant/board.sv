`default_nettype none
// Ten ordinary wrappers. Two for host communications, seven in the
// contention tree and a separate receiver watching the shared data line.
module tang_grant(input wire clk27, uart_rx, output wire uart_tx, output wire [5:0] led_n);
    reg [7:0] startup=0;
    always @(posedge clk27) startup<={startup[6:0],1'b1};
    wire reset_n=&startup;
    reg [2:0] sync;
    always @(posedge clk27) sync<=reset_n ? {sync[1:0],uart_rx} : 3'b111;

    localparam LISTEN=0, RECEIVE=1, START=2, WAIT_RESULT=3, WRITE=4, DRAIN=5;
    reg [2:0] state;
    wire rx_idle, tx_idle, rx_bad, tx_bad, rx_done, tx_done;
    wire [7:0] rx_byte;
    reg [95:0] packet;
    reg [3:0] bytes_left;
    wire launch=state==LISTEN && sync[2:1]==2'b10 && rx_idle && tx_idle;
    serial_engine listener(.clk(clk27),.rst_n(reset_n),.start(launch),.rx(uart_rx),
        .payload(8'b0),.idle(rx_idle),.bad(rx_bad),.finish(rx_done),.received(rx_byte),.tx());
    serial_engine #(.TX(1)) sender(.clk(clk27),.rst_n(reset_n),.start(state==WRITE),
        .rx(1'b1),.payload(packet[7:0]),.idle(tx_idle),.bad(tx_bad),.finish(tx_done),
        .received(),.tx(uart_tx));

    reg [7:0] token, seq;
    reg [15:0] cycles;
    wire idle, done;
    wire [3:0] raw, owner;
    wire [7:0] sample, error;
    wire [1:0] flags;
    grant_network net(.clk(clk27),.rst_n(reset_n),.start(state==START && idle),.token(token),
        .idle(idle),.done(done),.raw(raw),.owner(owner),.sample(sample),.flags(flags),.error(error));
    wire [87:0] body={done ? error : 8'hff, cycles, 6'b0, flags, sample,
                      raw, owner, token, seq, 24'h475645};
    wire [7:0] checksum=body[7:0]^body[15:8]^body[23:16]^body[31:24]^body[39:32]^
                        body[47:40]^body[55:48]^body[63:56]^body[71:64]^body[79:72]^body[87:80];
    reg [5:0] lights;
    assign led_n=~lights;
    always @(posedge clk27) begin
        if (!reset_n) begin
            state<=LISTEN; token<=0; cycles<=0; packet<=0; bytes_left<=0; seq<=0; lights<=0;
        end else case(state)
            LISTEN: if (launch) state<=RECEIVE;
            RECEIVE: if (rx_done) begin
                if (rx_bad) state<=LISTEN;
                else begin token<=rx_byte; cycles<=0; state<=START; end
            end
            START,WAIT_RESULT: begin
                if ((state==WAIT_RESULT && done) || cycles==16'hffff) begin
                    packet<={checksum,body}; bytes_left<=12; state<=WRITE; seq<=seq+1'b1;
                    lights<={!done || (|error),raw!=owner,owner};
                end else begin
                    if (state==START && idle) state<=WAIT_RESULT;
                    cycles<=cycles+1'b1;
                end
            end
            WRITE: if (tx_idle) state<=DRAIN;
            DRAIN: if (tx_done) begin
                packet<=packet>>8; bytes_left<=bytes_left-1'b1;
                state<=bytes_left==1 ? LISTEN : WRITE;
            end
            default: state<=LISTEN;
        endcase
    end
endmodule
`default_nettype wire
