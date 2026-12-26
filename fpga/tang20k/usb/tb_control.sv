// Independent host at the decoded packet boundary. This bench uses left-
// shifting CRCs with normal polynomials, unlike the companion's right shifts.
module tb_control;
    reg clk=0, reset=1, rx_valid=0;
    reg [3:0] rx_len;
    reg [87:0] rx_packet;
    wire tx_start, configured;
    wire [3:0] tx_len;
    wire [87:0] tx_packet;
    wire [6:0] address;
    usb_control dut(.*);
    always #5 clk=~clk;
    integer packets=0, responses=0, slowest=0;
    localparam [7:0] SETUP=8'h2d, IN=8'h69, OUT=8'he1, DATA0=8'hc3,
                     DATA1=8'h4b, ACK=8'hd2, STALL=8'h1e;
    function automatic [23:0] token(input [7:0] pid,input [6:0] addr,input [3:0] ep);
        reg [4:0] c;
        integer i;
        begin
            token={5'd0,ep,addr,pid};
            c=31;
            for(i=8;i<19;i=i+1)
                c=(c<<1)^((c[4]^token[i])?5'h05:5'h0);
            for(i=0;i<5;i=i+1) token[19+i]=~c[4-i];
        end
    endfunction
    function automatic [87:0] data(input [7:0] pid,input integer n,input [63:0] bytes);
        reg [15:0] c;
        integer i;
        begin
            data={16'h0,bytes,pid};
            c=16'hffff;
            for(i=0;i<8*n;i=i+1)
                c=(c<<1)^((c[15]^bytes[i])?16'h8005:16'h0);
            for(i=0;i<16;i=i+1) data[8+8*n+i]=~c[15-i];
        end
    endfunction
    task automatic xfer(input integer n,input [87:0] bits,input integer m,input [87:0] answer);
        integer i, seen;
        reg [87:0] mask;
        begin
            packets=packets+1;
            // Deliberate garbage above rx_len detects fixed-width assumptions.
            rx_packet=bits | ({88{1'b1}}<<(8*n));
            rx_len=n; rx_valid=1;
            seen=0;
            mask=~({88{1'b1}}<<(8*m));
            for(i=0;i<=25;i=i+1) begin
                @(negedge clk);
                rx_valid=0;
                if(tx_start!==1'b0) begin
                    if(seen || m==0 || tx_start!==1'b1 || tx_len!==m ||
                       (tx_packet & mask)!==(answer & mask))
                        $fatal(1,"packet %0d received %h/%0d, expected %h/%0d",
                            packets,tx_packet,tx_len,answer,m);
                    seen=1; responses=responses+1;
                    if(i>slowest) slowest=i;
                end
            end
            if(m!=0 && !seen) $fatal(1,"missing response at packet %0d",packets);
        end
    endtask
    task automatic setup(input [7:0] kind,req,input [15:0] val,idx,len);
        begin
            xfer(3,token(SETUP,address,0),0,0);
            xfer(11,data(DATA0,8,{len,idx,val,req,kind}),1,ACK);
        end
    endtask
    task automatic get(input [7:0] pid,input integer n,input [63:0] payload);
        begin
            xfer(3,token(IN,address,0),n+3,data(pid,n,payload));
        end
    endtask
    task automatic ack;
        xfer(1,ACK,0,0);
    endtask
    task automatic finish_read;
        begin
            xfer(3,token(OUT,address,0),0,0);
            xfer(3,data(DATA1,0,0),1,ACK);
        end
    endtask
    task automatic restart;
        begin
            reset=1; repeat(3) @(negedge clk); reset=0;
            if(address!==0 || configured!==0 || tx_start!==0) $fatal(1,"reset");
        end
    endtask
    integer i;
    reg [15:0] nonce;
    initial begin
        restart();
        // Damaged token, bad setup CRC, wrong toggle or packet length.
        xfer(3,token(SETUP,0,0)^24'h800000,0,0);
        xfer(11,data(DATA0,8,64'h0000_0000_0007_0500),0,0);
        xfer(3,token(SETUP,0,0),0,0);
        xfer(11,data(DATA0,8,64'h0000_0000_0007_0500)^88'h1000,0,0);
        xfer(3,token(SETUP,0,0),0,0);
        xfer(11,data(DATA1,8,64'h0000_0000_0007_0500),0,0);
        xfer(3,token(SETUP,0,0),0,0);
        xfer(10,data(DATA0,7,0),0,0);
        // Short probe with early OUT, a bad status CRC, repeated status.
        setup('h80,6,'h100,0,64);
        get(DATA1,8,64'h0800000001100112); ack();
        xfer(3,token(OUT,0,0),0,0);
        xfer(3,data(DATA1,0,0)^24'h010000,0,0);
        finish_read(); finish_read();
        restart();
        setup(0,5,37,0,0);
        get(DATA1,0,0);
        if(address!==0) $fatal(1,"address changed before status ACK");
        xfer(1,8'hd3,0,0); ack(); // invalid PID kills the original ACK window
        if(address!==0) $fatal(1,"unpaired ACK applied address");
        get(DATA1,0,0); get(DATA1,0,0); ack();
        if(address!==37) $fatal(1,"address did not commit");
        xfer(3,token(IN,0,0),0,0);
        xfer(3,token(IN,37,1),0,0);
        setup('h80,6,'h100,0,18);
        for(i=0;i<24;i=i+1) xfer(3,token(IN,37,0)^(24'b1<<i),0,0);
        get(DATA1,8,64'h0800000001100112);
        get(DATA1,8,64'h0800000001100112); ack();
        get(DATA0,8,64'h0100010000011209); ack();
        get(DATA1,2,64'h0100); ack(); finish_read();
        // Unrecognized OS string, then a fresh SETUP clears the protocol stall.
        setup('h80,6,'h3ee,0,255); xfer(3,token(IN,37,0),1,STALL);
        setup('h80,6,'h300,0,255);
        get(DATA1,4,32'h04090304); ack(); finish_read();
        setup('h80,6,'h301,'h409,255);
        get(DATA1,8,64'h0073006100450316); ack();
        get(DATA0,8,64'h0072006500560079); ack();
        get(DATA1,6,48'h007900660069); ack(); finish_read();
        setup('h80,6,'h200,0,9);
        get(DATA1,8,64'hc000010100120209); ack();
        get(DATA0,1,0); ack(); finish_read();
        setup('h80,6,'h200,0,255);
        get(DATA1,8,64'hc000010100120209); ack();
        get(DATA0,8,64'h00ff000000040900); ack();
        get(DATA1,2,0); ack(); finish_read();
        setup('h80,8,0,0,1); get(DATA1,1,0); ack(); finish_read();
        setup(0,9,2,0,0); xfer(3,token(IN,37,0),1,STALL);
        setup(0,9,1,0,0); get(DATA1,0,0);
        if(configured!==0) $fatal(1,"configuration changed early");
        ack();
        if(configured!==1) $fatal(1,"configuration missing");
        setup('h80,8,0,0,1); get(DATA1,1,1); ack(); finish_read();
        setup('h80,0,0,0,2); get(DATA1,2,1); ack(); finish_read();
        setup('h81,0,0,0,2); get(DATA1,2,0); ack(); finish_read();
        setup('h82,0,0,'h80,2); get(DATA1,2,0); ack(); finish_read();
        setup('h81,10,0,0,1); get(DATA1,1,0); ack(); finish_read();
        setup('h01,11,0,0,0); get(DATA1,0,0); ack();
        for(i=0;i<256;i=i+1) begin
            nonce=i*257;
            setup('hc0,'h42,nonce,0,4);
            get(DATA1,4,{~nonce,nonce}); ack(); finish_read();
        end
        // SETUP interrupts an unacknowledged IN. One stale ACK is harmless.
        setup('h80,6,'h100,0,8); get(DATA1,8,64'h0800000001100112);
        setup(0,9,0,0,0); ack();
        if(configured!==1) $fatal(1,"unpaired ACK deconfigured");
        get(DATA1,0,0); ack();
        if(configured!==0) $fatal(1,"deconfiguration failed");
        setup(0,5,9,0,0); get(DATA1,0,0); restart(); ack();
        if(address!==0) $fatal(1,"stale ACK survived reset");
        $display("PASS EP0 %0d host packets, %0d responses, max latency %0d clocks",
                 packets,responses,slowest);
        $finish;
    end
endmodule
