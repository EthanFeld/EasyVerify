`timescale 1ns/1ps
`default_nettype none
// Independently exercise each depth-40 binary through public TT ports.
// No tree expansion. An external source supplies each possible local input,
// including parent permission after a negative recommendation.
module tb_roles;
    localparam integer TOP=41, PERIOD=824;
    localparam [1:0] CLEAR=0, PUSH=1, RUN=2;
    reg clk=0, rst_n=0, status=1, req=0;
    reg [1:0] cmd=0;
    reg [7:0] data=0;
    reg [3:0] pins=0;
    wire [7:0] out, value, oe;
    reg [31:0] image[0:65*(TOP+1)-1];
    integer h, rows, checked;
    always #5 clk=!clk;
    initial #10000000 $fatal(1,"timeout");
    tt_um_easyverify chip(.clk(clk),.rst_n(rst_n),.ena(1'b1),
        .ui_in(data),.uo_out(out),.uio_in({req,cmd,status,pins}),
        .uio_out(value),.uio_oe(oe));

    task tick;
        begin @(negedge clk); end
    endtask
    task command(input [1:0] opcode, input [7:0] payload);
        begin
            cmd=opcode; status=1; data=payload; tick;
            req=1; repeat(3) tick;
            if(out[3:2]!==2'b01 || oe!==0) $fatal(1,"load h=%d status %h",h,out);
            req=0; repeat(3) tick;
            if(out[2]!==0) $fatal(1,"stuck echo h=%d",h);
        end
    endtask
    task load;
        integer w,b,r;
        begin
            command(CLEAR,0);
            for(w=1;w<=image[65*h];w=w+1)
                for(b=0;b<4;b=b+1) command(PUSH,image[65*h+w][8*b+:8]);
            if(out!==8'h10) $fatal(1,"rejected image h=%d",h);
            command(CLEAR,8'hb0);
            // Every unrelated leaf TX bit disagrees with the intended LSB.
            for(r=0;r<rows;r=r+1) command(PUSH,h==0 ? (r[1] ? 8'h01 : 8'hfe) : 8'h96);
        end
    endtask

    // Relative to the falling-edge observation at phase t, an external
    // drive is first visible to the core at t+3. Pass 0 presents a legal
    // nine-tick pulse per neighbor with zero to two extra delay registers.
    // Pass 1 is a timing probe, intentionally outside the link contract.
    // At each used pin give the right bit for exactly the expected sample
    // and its inverse everywhere else in that row.
    function automatic stimulus(input integer probe,t,drive,delay,read_tick,input bit_in);
        if(probe) stimulus=t==read_tick-3 ? bit_in : !bit_in;
        else stimulus=t>=drive+delay && t<drive+delay+9 ? bit_in : 1'bz;
    endfunction

    task execute(input integer probe);
        integer t,r,up,down,first_read;
        reg [2:0] votes, selected;
        reg permit;
        reg [7:0] enable, driven;
        begin
            up=10*h; down=822-up;
            first_read=up-(h==1 ? 3 : 2);
            cmd=RUN; status=1; data=8'hf0; pins=4'bxxxx; tick;
            req=1; repeat(3) tick;
            if(out[2]!==1) $fatal(1,"RUN echo h=%d",h);
            req=0;
            for(r=0;r<rows;r=r+1) begin
                votes=h==TOP ? r[2:0] : r[3:1];
                permit=r[0];
                // Flat grant table, with P1 as the low bit.
                case(votes)
                    3,7: selected=3;
                    5: selected=5;
                    6: selected=6;
                    default: selected=0;
                endcase
                for(t=0;t<PERIOD;t=t+1) begin
                    tick;
                    if(out[7:3] !== (r==rows-1 && t==PERIOD-1 ? 5'b01010 : 5'b10010))
                        $fatal(1,"status h=%d row=%d t=%d: %h",h,r,t,out);
                    enable=0; driven=0;
                    if(h<TOP && t>=up && t<up+9) begin
                        enable=1;
                        driven=h==0 ? r[1] : h==1 ? |selected : &votes[1:0];
                    end
                    if(h>0 && t>=down && t<down+9) begin
                        enable=h==1 ? 14 : 6;
                        if(h==1) driven=permit ? {selected,1'b0} : 0;
                        else driven=(h==TOP ? &votes[1:0] : permit) ? 6 : 0;
                    end
                    if(oe!==enable || (value&enable)!==driven)
                        $fatal(1,"probe=%d h=%d row=%d t=%d expected %h/%h got %h/%h",
                               probe,h,r,t,enable,driven,oe,value);
                    pins=4'bxxxx;
                    if(h<TOP) pins[0]=stimulus(probe,t,down-10,h%3,down-1,permit);
                    if(h>0) begin
                        pins[1]=stimulus(probe,t,up-10,(h+1)%3,first_read,votes[0]);
                        pins[2]=stimulus(probe,t,up-10,(h+2)%3,first_read+1,votes[1]);
                    end
                    if(h==1) pins[3]=stimulus(probe,t,up-10,h%3,first_read+2,votes[2]);
                end
            end
            status=0; cmd=0; data=8'h80;
            repeat(3) tick;
            if(out!==rows[7:0]) $fatal(1,"count h=%d got %h",h,out);
            for(r=0;r<rows;r=r+1) begin
                data=r;
                repeat(3) tick;
                if(out!==(h==0 ? {7'b0,r[0]} : 8'b0))
                    $fatal(1,"RX h=%d row=%d got %h",h,r,out);
                checked=checked+1;
            end
        end
    endtask

    initial begin
        $readmemh("roles.hex",image);
        repeat(4) tick; rst_n=1; tick;
        checked=0;
        for(h=0;h<=TOP;h=h+1) begin
            rows=h==0 || h==TOP ? 4 : h==1 ? 16 : 8;
            load;
            execute(0);
            execute(1);
        end
        $display("PASS %0d images, %0d cases per pass, %0d RX bytes, %0d active ticks",
                 TOP+1,checked/2,checked,checked*PERIOD);
        $finish;
    end
endmodule
`default_nettype wire
