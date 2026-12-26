// Digital host. ROM contains stimuli only. D+ samples and SE0 boundaries
// come from the DUT, and are read back independently over UART.
`default_nettype none
module usb_bench(input wire clk,rst_n,start,input wire [6:0] read_index,
    output reg [159:0] readout, output wire ready,output reg busy,
    output wire configured, output wire [6:0] address, output reg [6:0] ordinal);
    `include "host.vh"
    localparam IDLE=0, RESET=1, WAIT_J=2, LOAD=3, SEND=4, WAIT_D=5, RECV=6, SAVE=7;
    reg [2:0] state;
    reg [5:0] phase;
    reg [19:0] gap;
    reg [6:0] left;
    reg [127:0] stimulus;
    reg [127:0] trace;
    reg [6:0] cells;
    reg [8:0] latency;
    reg [1:0] hold_line;
    reg [2:0] eop;
    reg [4:0] errors;
    reg [159:0] memory[0:127];
    wire [135:0] vector=host(ordinal);
    wire [1:0] drive;
    wire oe,rx_ok,reset_bus,tx_fault;
    wire [87:0] bytes;
    wire [3:0] len;
    wire [1:0] line=state==RESET ? 0 :
        state==SEND ? (left>3 ? {~stimulus[0],stimulus[0]} : left==1 ? 2 : 0) :
        oe ? drive : 2;
    usb_link target(.clk(clk),.rst_n(rst_n),.line(line),.drive(drive),.oe(oe),
      .ready(ready),.address(address),.configured(configured),.bus_reset(reset_bus),
      .rx_valid(rx_ok),.rx_len(len),.rx_packet(bytes),.tx_fault(tx_fault));
    reg heard;
    always @(posedge clk) begin
        readout<=memory[read_index];
        if (state==SAVE)
            memory[ordinal]<={configured,address,heard,tx_fault,errors,
                              latency,cells,1'b0,trace};
        if (!rst_n) begin
            state<=IDLE; busy<=0; ordinal<=0; phase<=0; gap<=0;
        end else begin
            if (rx_ok) heard<=1;
            case(state)
            IDLE: if (start && ready) begin
                state<=RESET; busy<=1; gap<=0; ordinal<=0;
            end
            RESET: begin // ten milliseconds at 60 MHz
                gap<=gap+1'b1;
                if (gap==599999) begin state<=WAIT_J; gap<=0; end
            end
            WAIT_J: begin
                gap<=gap+1'b1;
                if (gap==(ordinal==0 ? 599999 : 119)) state<=LOAD;
            end
            LOAD: begin
                left<=vector[134:128]; stimulus<=vector[127:0];
                phase<=0; gap<=0; trace<=0; cells<=0; eop<=0;
                latency<=0; heard<=0; errors<=0; state<=SEND;
            end
            SEND: begin
                if (oe) errors[0]<=1;
                if (phase==39) begin
                    stimulus<=stimulus>>1; phase<=0; left<=left-1'b1;
                    if (left==1) state<=WAIT_D;
                end else phase<=phase+1'b1;
            end
            WAIT_D: begin
                if (oe) begin
                    hold_line<=drive; phase<=1; state<=RECV;
                    if (drive!=1) errors[1]<=1;
                end else if (latency==400) state<=SAVE;
                else latency<=latency+1'b1;
            end
            RECV: begin
                if (!oe) begin
                    if (phase!=0 || eop!=3) errors[2]<=1;
                    state<=SAVE;
                end else begin
                    if (phase==0) hold_line<=drive;
                    else if (drive!=hold_line) errors[3]<=1;
                    if (phase==20) begin
                        if (eop==0 && drive!=0) begin
                            if (drive==3 || cells>=120) errors[4]<=1;
                            trace[cells]<=drive[0]; cells<=cells+1'b1;
                        end else begin
                            if (eop>2 || drive!=(eop==2 ? 2 : 0)) errors[2]<=1;
                            eop<=eop+1'b1;
                        end
                    end
                    phase<=phase==39 ? 0 : phase+1'b1;
                    gap<=gap+1'b1;
                    if (gap>=5200) begin errors[4]<=1; state<=SAVE; end
                end
            end
            SAVE: begin
                if (ordinal==HOST_LAST) begin state<=IDLE; busy<=0; end
                else begin ordinal<=ordinal+1'b1; gap<=0; state<=WAIT_J; end
            end
            default: state<=IDLE;
            endcase
        end
    end
endmodule
`default_nettype wire
