`default_nettype none
// Internal Ethernet loopback. The board UART carries challenges and reports.
module tang_ethernet (
    input wire clk27, uart_rx,
    output wire uart_tx,
    output wire [5:0] led_n
);
    wire clk, locked;
    pll60 oscillator(.clock_in(clk27),.clock_out(clk),.locked(locked));
    reg [7:0] startup=0;
    always @(posedge clk) startup<={startup[6:0],locked};
    wire rst_n=&startup;

    // 60 MHz / 521 = 115163 baud, 8 data bits, no parity, one stop bit.
    reg [1:0] sync;
    reg [9:0] rwait;
    reg [3:0] rpos;
    reg [7:0] token;
    reg valid;
    always @(posedge clk) begin
        if (!rst_n) begin
            sync<=3; rwait<=0; rpos<=0; valid<=0; token<=0;
        end else begin
            sync<={sync[0],uart_rx};
            valid<=0;
            if (rpos==0) begin
                if (!sync[1]) begin rwait<=259; rpos<=1; end
            end else if (rwait!=0) rwait<=rwait-1'b1;
            else begin
                rwait<=520;
                rpos<=rpos+1'b1;
                if (rpos==1) begin if (sync[1]) rpos<=0; end
                else if (rpos==10) begin valid<=sync[1]; rpos<=0; end
                else token<={sync[1],token[7:1]};
            end
        end
    end

    wire busy, done;
    wire [119:0] report;
    reg pending;
    reg [119:0] snapshot;
    reg [7:0] checksum;
    reg [9:0] shifter, delay;
    reg [3:0] remaining;
    reg [4:0] bytes_left;
    wire start=valid && !busy && !pending && bytes_left==0 && remaining==0;
    ethernet_bench lab(.clk(clk),.rst_n(rst_n),.start(start),.token(token),
        .report(report),.busy(busy),.done(done),.led_n(led_n));

    // A request owns the UART until its entire 16-byte reply has left.
    assign uart_tx=shifter[0];
    always @(posedge clk) begin
        if (!rst_n) begin
            shifter<=10'h3ff; remaining<=0; delay<=0; bytes_left<=0;
            checksum<=0; snapshot<=0; pending<=0;
        end else if (start) pending<=1;
        else if (remaining!=0) begin
            if (delay==0) begin
                shifter<={1'b1,shifter[9:1]};
                remaining<=remaining-1'b1;
                delay<=520;
            end else delay<=delay-1'b1;
        end else if (bytes_left!=0) begin
            shifter<={1'b1,bytes_left==1 ? checksum : snapshot[7:0],1'b0};
            remaining<=10;
            delay<=520;
            bytes_left<=bytes_left-1'b1;
            checksum<=checksum^snapshot[7:0];
            snapshot<=snapshot>>8;
        end else if (done && pending) begin
            snapshot<=report;
            bytes_left<=16;
            checksum<=0;
            pending<=0;
        end
    end
endmodule
`default_nettype wire
