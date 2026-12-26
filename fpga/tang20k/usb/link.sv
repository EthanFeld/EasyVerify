// Both codec images are loaded through the standard Tiny Tapeout pins.
// The companion supplies raw packet bits, not transition or stuffing decisions.
`default_nettype none
module usb_link(input wire clk, rst_n, input wire [1:0] line,
    output wire [1:0] drive, output wire oe, output wire ready,
    output wire [6:0] address, output wire configured, output wire bus_reset,
    output wire rx_valid, output wire [3:0] rx_len, output wire [87:0] rx_packet,
    output wire tx_fault);
    // P0 D+, P1 D-. Low-speed J is 2, K is 1.
    reg [1:0] meta, heard;
    reg [9:0] zeros;
    always @(posedge clk) begin
        meta<=line;
        heard<=meta;
        if (!rst_n || heard!=0) zeros<=0;
        else if (!zeros[9]) zeros<=zeros+1'b1;
    end
    assign bus_reset=zeros[9]; // sustained SE0, never the normal two cells

    wire [7:0] rv,ro,rs,tv,to,ts;
    reg [10:0] load;
    reg loaded;
    wire [7:0] index=load[10:3];
    wire pulse=load[2:0]>=1 && load[2:0]<=4;
    wire [7:0] ri,ti;
    `include "codecs.vh"
    always @(posedge clk) begin
        if (!rst_n) begin load<=0; loaded<=0; end
        else if (!loaded) begin
            if (&load) loaded<=1;
            load<=load+1'b1;
        end
    end
    assign ready=loaded && rs[4] && ts[4] && !rs[3] && !ts[3];
    // A K transition launches the listening program. Its own two-stage
    // synchronizer sees the same K well before the center of the first cell.
    reg [3:0] rx_run,tx_run;
    reg [1:0] prev;
    reg listen;
    wire tx_start;
    wire [87:0] tx_packet;
    wire [3:0] tx_len;
    reg [5:0] defer_tx;
    always @(posedge clk) begin
        prev<=heard;
        if (!ready || !rst_n || bus_reset) begin
            rx_run<=0; tx_run<=0; defer_tx<=0; listen<=0;
        end else begin
            if (!rs[7] && !ts[7] && rx_run==0 && tx_run==0 &&
                defer_tx==0 && prev==2 && heard==1) begin
                rx_run<=8; listen<=1;
            end else if (rx_run!=0) rx_run<=rx_run-1'b1;
            else if (!rs[7]) listen<=0;
            // The serializer spends 40 clocks asking for the first bit.
            // Reserve the remaining turnaround time outside the codec.
            if (tx_start) defer_tx<=32;
            else if (defer_tx!=0) defer_tx<=defer_tx-1'b1;
            if (defer_tx==1) tx_run<=8;
            else if (tx_run!=0) tx_run<=tx_run-1'b1;
        end
    end
    wire [2:0] rcmd=loaded ? {rx_run>4,2'b10} : {pulse && index<RX_BYTES,2'b01};
    wire [2:0] tcmd=loaded ? {tx_run>4,2'b10} : {pulse && index<TX_BYTES,2'b01};
    tt_um_easyverify rx_chip(.clk(clk),.rst_n(rst_n),.ena(1'b1),.ui_in(ri),
      .uio_in({rcmd,1'b1,rv[3:2],line}),.uio_oe(ro),.uio_out(rv),.uo_out(rs));
    wire request=to[3] && tv[3];
    reg previous_request,bit_value;
    reg [95:0] output_bits;
    reg [6:0] remaining;
    always @(posedge clk) begin
        previous_request<=request;
        if (tx_start) begin
            output_bits<={tx_packet,8'h80};
            remaining<={tx_len,3'b000}+7'd8;
        end else if (previous_request && !request && remaining!=0) begin
            bit_value<=output_bits[0];
            output_bits<=output_bits>>1;
            remaining<=remaining-1'b1;
        end
    end
    wire stream=request ? (remaining!=0) : bit_value;
    tt_um_easyverify tx_chip(.clk(clk),.rst_n(rst_n),.ena(1'b1),.ui_in(ti),
      .uio_in({tcmd,1'b1,request,stream,line}),.uio_oe(to),.uio_out(tv),.uo_out(ts));
    assign oe=to[0] && to[1] && ready && !bus_reset;
    assign drive=tv[1:0];
    assign tx_fault=ts[5];

    // P3 of the listening chip qualifies the decoded bit on P2. A stuff
    // interval has P3 low, yet the output-enable remains asserted.
    reg [5:0] tick;
    reg [6:0] count;
    reg [7:0] octet;
    reg [87:0] bytes;
    reg bad;
    always @(posedge clk) begin
        if (rx_run!=0 || !rst_n || bus_reset) begin
            tick<=0; count<=0; octet<=0; bytes<=0; bad<=0;
        end else if (ro[3]) begin
            tick<=tick==39 ? 0 : tick+1'b1;
            if (tick==18 && rv[3]) begin
                if (count>=96) bad<=1;
                else begin
                    count<=count+1'b1;
                    octet<={rv[2],octet[7:1]};
                    if (count==7 && {rv[2],octet[7:1]}!=8'h80) bad<=1;
                    if (count[2:0]==7 && count>=8)
                        bytes[(count[6:3]-1)*8+:8]<={rv[2],octet[7:1]};
                end
            end
        end
    end
    assign rx_valid=listen && rx_run==0 && rs[6] && !rs[5] && !bad &&
                    count>=16 && count[2:0]==0 && !bus_reset;
    assign rx_len=count[6:3]-1'b1;
    assign rx_packet=bytes;
    usb_control control(.clk(clk),.reset(!rst_n || !ready || bus_reset),
      .rx_valid(rx_valid),.rx_len(rx_len),.rx_packet(rx_packet),
      .tx_start(tx_start),.tx_len(tx_len),.tx_packet(tx_packet),
      .address(address),.configured(configured));
endmodule
`default_nettype wire
