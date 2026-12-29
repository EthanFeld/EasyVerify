`timescale 1ps/1ps
`default_nettype none
// Public pins only, one image, one reset. A peer transition made between
// rising edges t and t+1 appears at the synchronized instruction input at t+3.
module hdq_pins;
    reg clk = 0, rst_n = 0;
    always #500000 clk = !clk;
    integer cycle = 0;
    reg [7:0] host = 0;
    reg [3:0] control = 1;
    reg peer = 0;
    wire [7:0] response, value, enables;
    tri1 bus;
    assign bus = enables[0] ? value[0] : 1'bz;
    assign bus = peer ? 1'b0 : 1'bz;
    wire [2:0] spare = cycle[7:5] ^ cycle[10:8];
    wire [7:0] pins = {control, spare, bus};
`ifdef USE_POWER_PINS
    supply1 power;
    supply0 ground;
`endif
    tt_um_easyverify dut (
`ifdef USE_POWER_PINS
        .VPWR(power), .VGND(ground),
`endif
        .clk(clk), .rst_n(rst_n), .ena(1'b1),
        .ui_in(host), .uio_in(pins), .uo_out(response),
        .uio_out(value), .uio_oe(enables)
    );

    integer image, cases, log, nbytes, ncases, i, j, id;
    integer gap [0:7], width [0:7], falls, slot, next_fall, next_rise;
    reg active = 0, previous;
    reg [7:0] address, octet;
    wire [40:0] state = {host,pins,response,value,enables,peer};
    reg [40:0] last;

    task sample;
        begin
            @(negedge clk);
            if (active) begin
                // Start the turnaround timer on the ninth physical fall
                // (break plus eight command bits), independently of the judge.
                if (falls < 9 && previous && !bus) begin
                    falls = falls + 1;
                    if (falls == 9 && gap[0] >= 0) next_fall = cycle + gap[0];
                end
                if (cycle == next_rise) peer = 0;
                if (cycle == next_fall) begin
                    peer = 1;
                    next_fall = -1;
                    next_rise = -1;
                    if (width[slot] >= 0) begin
                        next_rise = cycle + width[slot];
                        slot = slot + 1;
                        if (slot < 8 && gap[slot] >= 0) next_fall = cycle + gap[slot];
                    end
                end
            end
            #1;
            if (^state === 1'bx) $fatal(1,"unknown public pin at cycle %0d",cycle);
            previous = bus;
            // Lossless change log: the final count also covers quiet clocks.
            if (state !== last)
                $fdisplay(log,"%0d %0d %0d %0d %0d %0d %0d",
                          cycle,host,pins,response,value,enables,peer);
            last = state;
            cycle = cycle + 1;
        end
    endtask

    task request(input [1:0] op, input [7:0] payload);
        begin
            host = payload;
            control = {1'b0,op,1'b1}; sample();
            control[3] = 1; repeat (3) sample();
            control[3] = 0;
            if (op != 2) repeat (3) sample();
        end
    endtask

    integer tick;
    initial begin
        image = $fopen("bytes.txt","r");
        cases = $fopen("cases.txt","r");
        log = $fopen("pins.txt","w");
        if (!image || !cases || !log) $fatal(1,"missing test files");
        if ($fscanf(image,"%d",nbytes)!=1 || nbytes<4 || nbytes>256)
            $fatal(1,"bad image length");
        if ($fscanf(cases,"%d",ncases)!=1 || ncases<1) $fatal(1,"bad case count");
        repeat (6) @(negedge clk);
        rst_n = 1;
        repeat (4) sample();
        request(0,0);
        for (i=0;i<nbytes;i=i+1) begin
            if ($fscanf(image,"%d",octet)!=1) $fatal(1,"short image");
            request(1,octet);
        end
        for (id=1;id<=ncases;id=id+1) begin
            if ($fscanf(cases,"%d",address)!=1) $fatal(1,"missing address");
            for (j=0;j<8;j=j+1)
                if ($fscanf(cases,"%d %d",gap[j],width[j])!=2) $fatal(1,"short case");
            for (j=0;j<8;j=j+1) octet[7-j] = address[j];
            request(2,octet);
            active = 1;
            falls = 0;
            slot = 0;
            next_fall = -1;
            next_rise = -1;
            tick = 0;
            while (!response[6]) begin
                if (tick >= 4096) $fatal(1,"case %0d did not terminate",id);
                sample();
                tick = tick + 1;
            end
            active = 0;
            peer = 0;
            host = 0;
            control = 0; repeat (2) sample();
            control = 1; repeat (2) sample();
        end
        $fdisplay(log,"%0d",cycle);
        $fclose(log);
        $fclose(image);
        $fclose(cases);
        $finish;
    end
endmodule
`default_nettype wire
