`default_nettype none
// The controller only loads and observes. Each sensor's lane B decides
// whether to drive the bus directly from three samples on the grant wire.
module grant_network(
    input wire clk,rst_n,start,
    input wire [7:0] token,
    output wire idle,done,
    output reg [3:0] raw,owner,
    output reg [7:0] sample,
    output reg [1:0] flags,
    output reg [7:0] error
);
    `include "grant_rom.vh"
    localparam LOAD_A=0,PAIR=1,LOAD_B=2,READY=3,REFILL=4,PUSH_A=5,PUSH_B=6,
               RUN=7,EXEC=8,CHECK=9,COUNT_A=10,COUNT_B=11,READ_A=12,READ_B=13,REPORT=14;
    reg [3:0] state;
    reg [2:0] cycle;
    reg [7:0] offset,saved;
    reg [8:0] tick;
    wire [7:0] reply[1:8],value[1:8],oe[1:8];
    wire [7:2] link,conflict;
    wire [8:1] bad_cmd,bad_status,bad_count,bad_pin;
    wire [3:0] drives,lines;
    wire uart=&lines;
    wire loading=state==LOAD_A || state==LOAD_B;
    wire init_cmd=loading || state==PAIR || state==REFILL || state==PUSH_A || state==PUSH_B;
    wire status=state<COUNT_A || state==REPORT;
    wire [1:0] cmd=state==RUN || state==EXEC ? 2 :
        loading || state==PUSH_A || state==PUSH_B || state==READ_B || state==COUNT_B ? 1 : 0;
    wire count=state==COUNT_A || state==COUNT_B;
    // Two register stages separate the external pins from instruction reads.
    wire upset=state==EXEC && saved[7:6]!=0 && tick==9'd26+saved[7:6];
    assign idle=state==READY;
    assign done=state==REPORT;

    for (genvar k=1;k<=8;k=k+1) begin : node
        localparam [2:0] A_KIND=k==1 ? 0 : k<4 ? 1 : k<8 ? 2 : 3;
        localparam [2:0] B_KIND=k==8 ? 5 : 4;
        wire [2:0] kind=state==LOAD_B ? B_KIND : A_KIND;
        wire [31:0] word_data=grant_word(kind,offset[7:2]);
        wire [7:0] image_byte=word_data[{offset[1:0],3'b000}+:8];
        wire selected=(state!=PAIR && state!=PUSH_B && state!=LOAD_B || k>=4) &&
                     (!loading || offset<grant_size(kind));
        wire strobe=(init_cmd || state==RUN) && selected && cycle>=1 && cycle<=3;
        wire [3:0] pins;
        wire [7:0] row;
        wire [7:0] payload=loading ? image_byte : state==PAIR ? 8'ha5 :
            state==REFILL ? 8'hb0 : count ? 8'h80 :
            state==PUSH_A || state==PUSH_B ? row : 8'd0;
        tt_um_easyverify chip(.clk(clk),.rst_n(rst_n),.ena(1'b1),.ui_in(payload),
            .uo_out(reply[k]),.uio_in({strobe,cmd,status,pins}),
            .uio_out(value[k]),.uio_oe(oe[k]));
        assign bad_cmd[k]=reply[k][3] || reply[k][2]!=(selected && cycle>=4);
        assign bad_status[k]=state==EXEC ? reply[k][7:3]!=5'b10010 : reply[k]!=8'h50;
        assign bad_count[k]=reply[k]!=8'd1;
        if (k<8) begin
            if (k==1) assign pins[0]=0;
            else begin
                localparam integer SIDE=1+k%2;
                assign link[k]=oe[k][0] ? value[k][0] :
                               oe[k/2][SIDE] && value[k/2][SIDE];
                assign pins[0]=link[k] ^ (k>=4 && upset);
                assign conflict[k]=oe[k][0] && oe[k/2][SIDE];
            end
            if (k<4) begin
                assign row=0;
                assign pins[2:1]={link[2*k+1],link[2*k]};
                assign pins[3]=k==1 ? saved[5] : saved[4];
                assign bad_pin[k]=oe[k][3] || (k==1 && oe[k][0]);
            end else begin
                localparam [7:0] SALT=8'h31*(k-3);
                assign row=state==PUSH_A ? {7'b0,saved[k-4]} : saved^SALT;
                assign pins[3:1]={pins[0],uart,1'b0};
                assign drives[k-4]=oe[k][2];
                assign lines[k-4]=!oe[k][2] || value[k][2];
                assign bad_pin[k]=oe[k][3] || oe[k][1];
            end
        end else begin
            assign row=0;
            assign pins={uart,1'b0,uart,1'b0};
            assign bad_pin[k]=|oe[k];
        end
    end

    // A tick's registered drive is observable at the following edge.
    wire frame=state==EXEC && tick>=33 && tick<=332;
    wire collision=|(drives & (drives-1'b1));
    wire nonbinary=|{reply[4][7:1],reply[5][7:1],reply[6][7:1],reply[7][7:1]};
    wire [7:0] decoded;
    for (genvar i=0;i<8;i=i+1) assign decoded[i]=reply[8][7-i];
    always @(posedge clk) begin
        if (!rst_n) begin
            state<=LOAD_A; cycle<=0; offset<=0; saved<=0; tick<=0;
            raw<=0; owner<=0; sample<=0; flags<=0; error<=0;
        end else begin
            // Error 0 is sticky across requests, since boot runs only once.
            if (init_cmd && (|bad_cmd)) error[0]<=1;
            if ((state==EXEC || state==CHECK) && (|bad_status)) error[1]<=1;
            if ((|bad_pin) || (|conflict)) error[2]<=1;
            if (collision) error[3]<=1;
            if (!frame ? |drives : tick!=33 && drives!=owner) error[4]<=1;
            if (frame && tick==33) owner<=drives;
            if (init_cmd) begin
                if (cycle!=6) cycle<=cycle+1'b1;
                else begin
                    cycle<=0;
                    if (loading && offset!=(state==LOAD_A ? BYTES_A-1 : BYTES_B-1))
                        offset<=offset+1'b1;
                    else begin
                        offset<=0;
                        state<=state+1'b1;
                    end
                end
            end else case (state)
                READY: if (start) begin
                    saved<=token;
                    error[7:1]<=0;
                    owner<=0;
                    state<=REFILL;
                end
                RUN: if (cycle==3) begin
                    cycle<=0; tick<=0; state<=EXEC;
                end else cycle<=cycle+1'b1;
                EXEC: if (tick==333) state<=CHECK;
                      else tick<=tick+1'b1;
                CHECK: state<=COUNT_A;
                COUNT_A,COUNT_B,READ_A,READ_B: if (cycle==2) begin
                    cycle<=0; state<=state+1'b1;
                    if (count && (|bad_count)) error[5]<=1;
                    if (state==READ_A) begin
                        raw<={reply[7][0],reply[6][0],reply[5][0],reply[4][0]};
                        sample<=decoded;
                        if (nonbinary) error[6]<=1;
                    end
                    if (state==READ_B) begin
                        flags<=reply[8][1:0];
                        if (reply[8]!=(owner==0 ? 8'd3 : 8'd1)) error[7]<=1;
                    end
                end else cycle<=cycle+1'b1;
                REPORT: state<=READY;
                default: begin state<=READY; error[0]<=1; end
            endcase
        end
    end
endmodule
`default_nettype wire
