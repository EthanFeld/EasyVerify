`timescale 1ps/1ps
`default_nettype none

// Two unrelated peers at the public pads. Load the shipping programs over
// the host port, then test both lane assignments without changing either image.
// Run from the repository root so $readmemh can find protocols/images.
module tb_mixed;
    localparam [1:0] CLEAR=0, PUSH=1, RUN=2;
    reg clk=0, rst_n=0, req=0, status=1, swap=0;
    reg [1:0] cmd=0;
    reg [7:0] data=0;
    wire [7:0] out, value, oe;
    reg uart=1, target_low=0, stretch_low=0;
    wire [1:0] drive = swap ? oe[3:2] : oe[1:0];
    // Open-drain bus with ideal pull-ups. The UART's spare pin stays low.
    wire sda = !(drive[0] || target_low);
    wire scl = !(drive[1] || stretch_low);
    wire [3:0] pads = swap ? {scl,sda,uart,1'b0} : {uart,1'b0,scl,sda};
    tt_um_easyverify dut (
        .clk(clk), .rst_n(rst_n), .ena(1'b1), .ui_in(data), .uo_out(out),
        .uio_in({req,cmd,status,pads}), .uio_out(value), .uio_oe(oe)
    );
    always #8333 clk = !clk;
    initial #2000000000 $fatal(1, "stalled handshake or transfer");

    task tick;
        begin
            @(negedge clk);
            if ((oe & (swap ? 8'hf3 : 8'hfc)) !== 0 || (oe & value) !== 0)
                $fatal(1, "contention or driven high at %t", $time);
        end
    endtask

    task request;
        input [1:0] op;
        input [7:0] payload;
        begin
            status=1; cmd=op; data=payload;
            tick;
            req=1;
            while (out[2] !== 1'b1) tick;
            req=0;
        end
    endtask

    task send;
        input [1:0] op;
        input [7:0] payload;
        begin
            request(op,payload);
            while (out[2] !== 1'b0) tick;
        end
    endtask

    reg [31:0] i2c_image [0:63], uart_image [0:9];
    task load_lane;
        input lane_b;
        integer i, j;
        reg [31:0] word;
        begin
            send(CLEAR,lane_b ? 8'ha5 : 8'h00);
            if (out !== 0 || oe !== 0) $fatal(1, "CLEAR failed");
            for (i=0; i<(lane_b == swap ? 64 : 10); i=i+1) begin
                word = lane_b == swap ? i2c_image[i] : uart_image[i];
                for (j=0; j<4; j=j+1) send(PUSH,word[8*j+:8]);
            end
            if (out !== 8'h10) $fatal(1, "lane %0d not ready",lane_b);
        end
    endtask

    integer cases=0, clocks=0;
    task transfer;
        input [6:0] address;
        input [7:0] reply, serial;
        input integer phase, stretch;
        input nack, bad_stop;
        integer t, bit_no, uart_end, slot, fall, rise, starts, stop_at;
        reg prev_scl, prev_sda, target_slot, expected_fault;
        reg [7:0] raw;
        reg [37:0] bits;
        begin
            // Expected SDA at each SCL rise: write, pointer 0, repeated
            // START setup, read, target byte, controller NACK, STOP setup.
            bits = {address,1'b0,nack,8'h00,1'b0,1'b1,address,1'b1,
                    1'b0,reply,1'b1,1'b0};
            for (t=0; t<8; t=t+1) raw[7-t]=serial[t];
            uart_end = phase + 2 + 9*521 + 260 + !bad_stop;
            prev_scl=1; prev_sda=1;
            slot=-1; fall=-1; rise=-1; starts=0; stop_at=-1;
            request(RUN,{address,1'b0});
            if (out !== 8'h94 || oe !== 0) $fatal(1, "bad launch");
            // The UART sender runs at exactly 115200 baud, independently
            // of both the 521-tick receiver and the stretched I2C clock.
            for (t=0; stop_at<0 || t<=stop_at+100 || t<=uart_end; t=t+1) begin
                bit_no = t<phase ? -1 : ((t-phase)*6)/3125;
                uart=1;
                if (bit_no==0 || (bit_no==9 && bad_stop)) uart=0;
                else if (bit_no>=1 && bit_no<=8) uart=serial[bit_no-1];
                tick;
                if (prev_scl && !scl) begin
                    if (starts==0 || stop_at>=0 || (rise>=0 && t-rise<36))
                        $fatal(1, "unexpected SCL fall at %0d",t);
                    slot=slot+1;
                    if (slot>(nack ? 9 : 37)) $fatal(1, "too many SCL pulses");
                    fall=t;
                end
                target_slot = slot==8 || slot==17 || (slot>=27 && slot<=35);
                // Hold old SDA for 24 clocks after each observed falling
                // edge. Stretch the first data clock before it is released.
                if (slot>=0 && t==fall+24) begin
                    target_low = target_slot && !bits[37-slot];
                    stretch_low = slot==28 && stretch>0;
                end
                if (slot==28 && t==fall+90+stretch) stretch_low=0;
                #1;
                if (target_slot && t>=fall+24 && drive[0] !== 0)
                    $fatal(1, "controller owns target slot %0d",slot);
                if (!prev_scl && scl) begin
                    // The fixed read direction follows the rotating address
                    // loop, whose last 20-clock hold precedes this low phase.
                    if (t-fall != 90+(slot==26 ? 20 : 0)+(slot==28 ? stretch : 0) ||
                        (rise>=0 && t-rise<150)) $fatal(1, "SCL timing slot %0d",slot);
                    if (sda !== bits[37-slot] || drive[0] !== (!target_slot && !sda))
                        $fatal(1, "SDA or ownership slot %0d",slot);
                    rise=t;
                end
                if (prev_sda != sda && scl) begin
                    if (!prev_scl || (rise>=0 && t-rise<36))
                        $fatal(1, "SDA unstable at SCL high");
                    if (!sda) begin
                        if (starts>1 || slot!=(starts==0 ? -1 : 18) || stop_at>=0)
                            $fatal(1, "unexpected START");
                        starts=starts+1;
                    end else begin
                        if (slot!=(nack ? 9 : 37) || starts!=(nack ? 1 : 2) || stop_at>=0)
                            $fatal(1, "unexpected STOP");
                        stop_at=t;
                    end
                end
                prev_scl=scl; prev_sda=sda;
                // The I2C image waits 100 clocks after STOP. A failed lane
                // reports fault while the healthy peer continues through HALT.
                expected_fault = (bad_stop && t>=uart_end) ||
                                 (nack && stop_at>=0 && t>=stop_at+100);
                if (out[7:3] !== {t<uart_end || stop_at<0 || t<stop_at+100,
                                  t>=uart_end && stop_at>=0 && t>=stop_at+100,
                                  expected_fault,2'b10})
                    $fatal(1, "case %0d status %h cycle %0d",cases,out,t);
            end
            clocks=clocks+t;
            if (out[2:0] !== 0 || oe !== 0 || !scl || !sda) $fatal(1, "bus not released");
            uart=1; status=0;
            cmd={1'b0,swap}; tick;
            if (!nack && out !== reply) $fatal(1, "I2C RX %h expected %h",out,reply);
            cmd={1'b0,!swap}; tick;
            if (!bad_stop && out !== raw) $fatal(1, "UART RX %h expected %h",out,raw);
            cases=cases+1;
        end
    endtask

    integer assignment_id;
    initial begin
        $readmemh("protocols/images/combined-400.hex",i2c_image);
        $readmemh("protocols/images/uart-rx-115200.hex",uart_image);
        repeat (4) tick;
        rst_n=1;
        for (assignment_id=0; assignment_id<2; assignment_id=assignment_id+1) begin
            swap=assignment_id[0];
            load_lane(0);
            load_lane(1);
            // Both completion orders, each peer failing alone, then reuse.
            transfer(7'h40,8'h96,8'h37, 120,   0,0,0);
            transfer(7'h52,8'h00,8'hff,1900, 213,0,0);
            transfer(7'h21,8'h00,8'hc1,  17,   0,1,0);
            transfer(7'h55,8'ha5,8'h00, 510,3200,0,1);
            transfer(7'h6a,8'hff,8'h4b, 911,  41,0,0);
        end
        $display("PASS mixed I2C + UART: %0d cases, %0d execution clocks, both lane assignments",cases,clocks);
        $finish;
    end
endmodule
`default_nettype wire
