`timescale 1ps/1ps
`default_nettype none
// Reusable black-box fixture. A stimulus file changes only external pin levels.
// Record actual drive and direction changes, completion, faults and host reads.
module pads;
    reg clk=0, rst_n=0, req=0, status=1;
    reg [1:0] op=0;
    reg [7:0] data=0;
    reg [3:0] external_pins=0;
    wire [7:0] uo, value, oe;
    wire [3:0] pins = (value[3:0] & oe[3:0]) | (external_pins & ~oe[3:0]);
    tt_um_easyverify dut (
`ifdef USE_POWER_PINS
        .VPWR(1'b1), .VGND(1'b0),
`endif
        .clk(clk), .rst_n(rst_n), .ena(1'b1),
        .ui_in(data), .uo_out(uo), .uio_in({req, op, status, pins}),
        .uio_out(value), .uio_oe(oe)
    );
    integer half_period;
    initial begin
        if (!$value$plusargs("half=%d",half_period)) $fatal(1,"need half period in ps");
        forever #(half_period) clk = ~clk;
    end
    initial begin
        repeat (2000000) @(posedge clk);
        $fatal(1,"watchdog");
    end
    task command;
        input [1:0] code;
        input [7:0] payload;
        begin
            op=code; data=payload;
            @(negedge clk); req=1;
            while (uo[2]!==1) @(negedge clk);
            req=0;
            if (uo[3]!==0) $fatal(1,"loader error");
            if (code!=2) while (uo[2]!==0) @(negedge clk);
        end
    endtask
    reg [31:0] program_words [0:63];
    reg [7:0] payloads [0:63];
    reg [7:0] drive, last;
    integer size,rows,tx,t,i,j,fd,when_tick,level,limit;
    reg [7:0] second_payloads [0:63];
    task read_change;
        begin
            if ($fscanf(fd,"%d %d",when_tick,level)!=2) when_tick=-1;
        end
    endtask
    initial begin
        if (!$value$plusargs("words=%d",size) || !$value$plusargs("rows=%d",rows)
            || !$value$plusargs("tx=%d",tx) || !$value$plusargs("limit=%d",limit))
            $fatal(1,"missing arguments");
        $readmemh("firmware.hex",program_words,0,size-1);
        if (rows) $readmemh("rows.hex",payloads,0,rows-1);
        fd=$fopen("pins.txt","r");
        if (!fd) $fatal(1,"cannot open pin file");
        read_change;
        if (when_tick!=-1) $fatal(1,"missing idle");
        external_pins=level;
        read_change;
        repeat (8) @(negedge clk);
        rst_n=1;
        repeat (5) @(negedge clk);
        command(0,0);
        for(i=0;i<size;i=i+1)
            for (j=0;j<4;j=j+1) command(1,program_words[i][8*j+:8]);
        // Optional second lane runs the same serializer on its own TX data.
        if ($test$plusargs("pair")) begin
            if (!rows) $fatal(1,"paired serializer needs burst rows");
            $readmemh("second.hex",second_payloads,0,rows-1);
            command(0,8'ha5);
            for(i=0;i<size;i=i+1)
                for (j=0;j<4;j=j+1) command(1,program_words[i][8*j+:8]);
        end
        if(rows) begin
            command(0,8'hb0);
            for(i=0;i<rows;i=i+1) begin
                command(1,payloads[i]);
                if ($test$plusargs("pair")) command(1,second_payloads[i]);
            end
        end
        if (uo[4]!==1) $fatal(1,"image incomplete");
        command(2,tx);
        if (uo!==8'h94 || oe!==0) $fatal(1,"launch failed");
        t=0;
        while (uo[6]!==1 && t<limit) begin
            if (when_tick==t) begin external_pins=level; read_change; end
            @(negedge clk);
            drive={oe[3:0],value[3:0] & oe[3:0]};
            if (^drive===1'bx || oe[7:4]!==0 || uo[3]!==0) $fatal(1,"invalid pads or status");
            if (t==0 || drive!==last) $display("D %0d %02x",t,drive);
            last=drive;
            t=t+1;
        end
        if (uo[7:6]!==2'b01 || ^uo===1'bx) $fatal(1,"did not complete");
        $display("END %0d %0d",t,uo[5]);
        repeat (4) @(negedge clk);
        status=0; op=0;
        for (i=0;i<(rows ? rows+1 : 1);i=i+1) begin
            data=(rows && i==rows) ? 128 : i;
            repeat (4) @(negedge clk);
            if (^uo===1'bx) $fatal(1,"unknown result");
            $display("RX %02x",uo);
        end
        $finish;
    end
endmodule
`default_nettype wire
