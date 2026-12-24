`timescale 1ps/1ps
`default_nettype none

// Run from repository root. No hierarchy, backdoor state or internal preload.
// Compare the lines beginning TRACE across implementations in their exact order.
module tb_images;
    localparam [1:0] CLEAR=0, PUSH=1, RUN=2, ABORT=3;
    localparam PASSIVE=0, UART=1, COMBINED=2, READ_BYTE=3, WRITE_BYTE=4, TARGET=5;
    localparam SPI0=6, SPI1=7, SPI2=8, SPI3=9, JTAG=10;
    localparam [7:0] PEER=8'h96, DR=8'h4b;
    reg clk=0, rst_n=0, req=0, status=1;
    reg [1:0] cmd=0;
    reg [7:0] data=0;
    reg [3:0] peer=4'hf;
    wire [7:0] out, value, oe;
    wire [3:0] pads = (value[3:0] & oe[3:0]) | (peer & ~oe[3:0]);
    tt_um_easyverify dut (
`ifdef USE_POWER_PINS
        .VPWR(1'b1), .VGND(1'b0),
`endif
        .clk(clk), .rst_n(rst_n), .ena(1'b1), .ui_in(data), .uo_out(out),
        .uio_in({req,cmd,status,pads}), .uio_out(value), .uio_oe(oe)
    );
    always #8333 clk = !clk;

    integer cycle=0, id=0;
    reg [7:0] flags, rx;
    task tick;
        begin
            // The status-select pin is a combinational mux only. Observe
            // both ports after each rising edge before changing host data.
            @(posedge clk); #4800;
            flags=out; status=0;
            @(negedge clk);
            rx=out; status=1;
            if ((^{flags,rx,pads,oe,value}) === 1'bx || oe[7:4] !== 0)
                $fatal(1,"unknown output or host contention image %0d cycle %0d",id,cycle);
            if (flags[5] || flags[3] || (flags[7] && flags[6]))
                $fatal(1,"status %h image %0d cycle %0d",flags,id,cycle);
            $display("TRACE %02d %06d %02h %02h %02h %02h %02h %02h",
                     id,cycle,data,{req,cmd,1'b1,pads},value,oe,flags,rx);
            cycle=cycle+1;
            if (cycle>300000) $fatal(1,"global clock bound");
        end
    endtask

    task request;
        input [1:0] op;
        input [7:0] payload;
        begin
            cmd=op; data=payload;
            tick;
            req=1;
            repeat (3) tick;
            if (!flags[2]) $fatal(1,"missing request echo");
            req=0;
        end
    endtask

    task send;
        input [1:0] op;
        input [7:0] payload;
        begin
            request(op,payload);
            repeat (3) tick;
            if (flags[2]) $fatal(1,"request echo stuck");
        end
    endtask

    reg [31:0] image [0:63];
    task exercise;
        input string name;
        input integer words, mode, bit_ticks;
        input [7:0] tx, expected;
        integer i, j, t, slot, fall, index, start_data, last_slot;
        reg old_scl;
        begin
            id=id+1;
            for (i=0;i<64;i=i+1) image[i]=32'bx;
            $readmemh({"protocols/images/",name,".hex"}, image, 0, words-1);
            peer=mode==TARGET ? 4'h4 : 4'hf;
            send(CLEAR,0);
            if (flags!==0 || oe!==0 || rx!==0) $fatal(1,"clear %s",name);
            for (i=0;i<words;i=i+1) begin
                if ((^image[i]) === 1'bx) $fatal(1,"missing word %0d in %s",i,name);
                for (j=0;j<4;j=j+1) send(PUSH,image[i][8*j+:8]);
            end
            if (flags!==8'h10 || oe!==0) $fatal(1,"upload %s",name);
            request(RUN,tx);
            if (flags!==8'h94 || oe!==0) $fatal(1,"launch %s",name);
            slot=-1; fall=-1; old_scl=1;
            start_data=mode==COMBINED ? 28 : 9;
            last_slot=mode==COMBINED ? 37 : 18;
            for (t=0; !flags[6]; t=t+1) begin
                if (t>=75000 || !flags[7] || !flags[4]) $fatal(1,"run %s clock %0d",name,t);
                if (mode==UART) begin
                    // Idle, start, LSB-first data and a high stop bit.
                    index=t<29 ? -1 : (t-29)/bit_ticks;
                    peer[1]=index!=0;
                    if (index>=1 && index<=8) peer[1]=PEER[index-1];
                end else if (mode>=SPI0 && mode<=SPI3) begin
                    // Respond one clock after /CS (CPHA 0) or the leading edge
                    // (CPHA 1). A separate decoder checks both pad directions.
                    start_data=(1+(mode-SPI0)%2)*bit_ticks+1;
                    index=(t-start_data)/(2*bit_ticks);
                    peer[3]=1;
                    if (t>=start_data && index<8) peer[3]=PEER[7-index];
                end else if (mode==JTAG) begin
                    // USER1. TDO changes one tick after falling TCK. Check this
                    // schedule against a TAP driven by the observed TMS and TDI.
                    index=(t-1)/12;
                    peer[3]=1;
                    if (index>=10 && index<16) peer[3]=(index==10);
                    if (index>=21 && index<29) peer[3]=DR[index-21];
                end else if (mode==TARGET) begin
                    // External mode-0 controller, 30 clocks per SCLK period.
                    index=(t-20)/30;
                    peer=4'h4;
                    if (t>=20 && t<260)
                        peer={PEER[7-index],1'b0,((t-20)%30>=15),1'b0};
                    else if (t>=260 && t<275) peer=0;
                end
                tick;
                if (mode==COMBINED || mode==READ_BYTE || mode==WRITE_BYTE) begin
                    if ((oe & value)!==0 || oe[3:2]!==0) $fatal(1,"I2C drive %s",name);
                    if (old_scl && !pads[1]) begin
                        slot=slot+1;
                        fall=t;
                    end
                    old_scl=pads[1];
                    // React to observed SCL falls. ACK each address/write,
                    // send the read byte MSB first, release for NACK and STOP.
                    if (slot>=0 && t==fall+24) begin
                        peer[0]=1;
                        if (slot==8 || (mode!=READ_BYTE && slot==17) ||
                            (mode==COMBINED && slot==27)) peer[0]=0;
                        if (mode!=WRITE_BYTE && slot>=start_data && slot<start_data+8)
                            peer[0]=PEER[7-(slot-start_data)];
                        if (slot>last_slot) $fatal(1,"extra SCL edge in %s",name);
                    end
                end
            end
            if (flags!==8'h50 || rx!==expected)
                $fatal(1,"%s done %h RX %h expected %h",name,flags,rx,expected);
            if ((mode==COMBINED || mode==READ_BYTE || mode==WRITE_BYTE) &&
                (slot!=last_slot || pads[1:0]!==3 || oe!==0)) $fatal(1,"I2C end %s",name);
            send(ABORT,0);
            if (flags!==8'h10 || oe!==0 || rx!==0) $fatal(1,"abort %s",name);
            $display("IMAGE %s PASS run_clocks=%0d rx=%02h",name,t,expected);
        end
    endtask

    initial begin
        repeat (5) @(negedge clk);
        rst_n=1;
        exercise("spi-mode0",7,SPI0,6,8'hb2,PEER);
        exercise("spi-mode1",7,SPI1,6,8'h5c,PEER);
        exercise("spi-mode2",7,SPI2,6,8'h87,PEER);
        exercise("spi-mode3",7,SPI3,6,8'he9,PEER);
        exercise("uart-rx-115200",10,UART,521,0,8'h69);
        exercise("uart-rx-9600",33,UART,6250,0,8'h69);
        exercise("uart-tx-115200",9,PASSIVE,0,8'h93,0);
        exercise("uart-tx-9600",23,PASSIVE,0,8'h6c,0);
        exercise("combined-100",64,COMBINED,0,8'h80,PEER);
        exercise("combined-400",64,COMBINED,0,8'ha4,PEER);
        exercise("read-100",38,READ_BYTE,0,8'h81,PEER);
        exercise("read-400",38,READ_BYTE,0,8'ha5,PEER);
        exercise("write-100",46,WRITE_BYTE,0,8'h55,0);
        exercise("write-400",46,WRITE_BYTE,0,8'haa,0);
        exercise("jtag",30,JTAG,0,8'hc1,8'hd2);
        exercise("ws2812",28,PASSIVE,0,8'h49,0);
        exercise("spi-target-mode0",18,TARGET,0,8'h52,PEER);
        $display("PASS %0d firmware images, %0d pin trace clocks",id,cycle);
        $finish;
    end
endmodule
`default_nettype wire
