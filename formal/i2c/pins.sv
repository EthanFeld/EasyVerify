`timescale 1ps/1ps
`default_nettype none
// Only the public host and open-drain pins are visible to this peer.
// A target takes over SCL while it is low. Delays count from release.
// It must hear its own address and the read bit before pulling SDA low.
module i2c_pins;
    reg clk = 0, rst_n = 0;
    always #8333 clk = !clk;
    reg [7:0] host = 0;
    reg [3:0] control = 1;
    reg [1:0] target = 0;
    wire [7:0] response, value, enables;
    wire [1:0] bus = ~(target | (enables[1:0] & ~value[1:0]));
    wire [7:0] pins = {control, 2'b11, bus};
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

    integer image, cases, log, nbytes, ncases, id = 0, tick = 0, i, j;
    integer slot, age, left, stretch [0:18], watchdog;
    reg [7:0] incoming, outgoing, data, octet;
    reg [1:0] busy;
    reg previous, last_scl, active = 0, reject, selected;

    task sample;
        begin
            @(negedge clk);
            if (active) begin
                if (enables[1] && !previous) begin
                    slot = slot + 1;
                    if (slot > 18) $fatal(1,"extra SCL fall in case %0d",id);
                    age = 0;
                end
                if (enables[1]) begin
                    if (age == 24) begin
                        if (slot == 8) selected = incoming == outgoing && !reject;
                        if (slot == 8) target[0] = selected;
                        else if (slot >= 9 && slot < 17 && selected)
                            target[0] = !data[16-slot];
                        else target[0] = 0;
                        left = stretch[slot];
                        target[1] = left > 0;
                    end
                    age = age + 1;
                end else if (slot >= 0) begin
                    target[1] = left > 0;
                    if (left > 0) left = left - 1;
                end
                previous = enables[1];
            end
            #1;
            if (^{pins,response,value,enables} === 1'bx)
                $fatal(1,"unknown pin at tick %0d",tick);
            if (active && slot >= 0 && slot < 8 && bus[1] && !last_scl)
                incoming = {incoming[6:0],bus[0]};
            last_scl = bus[1];
            $fdisplay(log,"%0d,%0d,%0d,%0d,%0d,%0d,%0d",
                tick,id,host,pins,response,value,enables);
            tick = tick + 1;
        end
    endtask

    task command(input [1:0] op, input [7:0] payload);
        begin
            host = payload;
            control = {1'b0,op,1'b1}; sample();
            control[3] = 1; repeat (3) sample();
            control[3] = 0; repeat (3) sample();
        end
    endtask

    initial begin
        image = $fopen("bytes.txt","r");
        cases = $fopen("cases.txt","r");
        log = $fopen("trace.csv","w");
        if (!image || !cases || !log) $fatal(1,"missing test files");
        if ($fscanf(image,"%d",nbytes)!=1 || nbytes<4 || nbytes>256)
            $fatal(1,"bad image length");
        if ($fscanf(cases,"%d",ncases)!=1 || ncases<1)
            $fatal(1,"bad case count");
        $fdisplay(log,"cycle,test,ui_in,uio_in,uo_out,uio_out,uio_oe");
        repeat (6) @(negedge clk);
        rst_n = 1;
        repeat (4) sample();
        command(0,0);
        for (i=0;i<nbytes;i=i+1) begin
            if ($fscanf(image,"%d",octet)!=1) $fatal(1,"short image");
            command(1,octet);
        end
        for (id=1;id<=ncases;id=id+1) begin
            if ($fscanf(cases,"%d %d %d %d",outgoing,data,busy,reject)!=4)
                $fatal(1,"bad target case %0d",id);
            for (j=0;j<19;j=j+1)
                if ($fscanf(cases,"%d",stretch[j])!=1) $fatal(1,"missing stretch");
            target = busy;
            active = 1;
            previous = 0;
            selected = 0;
            incoming = 0;
            slot = -1;
            left = 0;
            command(2,outgoing);
            watchdog = 0;
            while (!response[6]) begin
                if (watchdog > 120000) $fatal(1,"test %0d did not terminate",id);
                sample();
                watchdog = watchdog + 1;
            end
            active = 0;
            // The external device releases the bus before a new RUN.
            target = 0;
            host = 0;
            control = 0; repeat (2) sample();
            control = 1; repeat (2) sample();
        end
        $fclose(log);
        $fclose(image);
        $fclose(cases);
        $display("Recorded %0d public clocks for %0d I2C cases", tick, ncases);
        $finish;
    end
endmodule
`default_nettype wire
