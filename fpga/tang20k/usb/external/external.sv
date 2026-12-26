`default_nettype none
// Isolated lab fixture only. No pull-up until a deliberate S1 hold.
module tang_usb_external #(parameter KEY_BITS=19) (
    input wire clk27, key1,
    inout wire dp, dm,
    output wire dm_pull,
    output wire [5:0] led_n
);
    wire clk, locked;
    pll60 oscillator(.clock_in(clk27),.clock_out(clk),.locked(locked));
    reg [7:0] startup=0;
    reg [1:0] key=0;
    always @(posedge clk) begin
        startup<={startup[6:0],locked};
        key<={key[0],key1};
    end
    wire rst_n=&startup;
    wire ready, oe, bus_reset, rx_valid, configured;
    wire [1:0] drive;
    wire [6:0] address;
    wire [87:0] packet;
    wire [3:0] len;

    // Require a stable release after power-up followed by a stable press.
    // Releasing S1 drops the enable immediately after synchronization.
    reg [KEY_BITS-1:0] stable=0;
    reg armed=0, enabled=0;
    always @(posedge clk) begin
        if (!rst_n || !ready) begin
            armed<=0; enabled<=0; stable<=0;
        end else if (enabled) begin
            if (!key[1]) begin
                enabled<=0; armed<=0; stable<=0;
            end
        end else if (key[1]!=armed) begin
            stable<=0;
        end else if (&stable) begin
            stable<=0;
            if (armed) enabled<=1;
            else armed<=1;
        end else stable<=stable+1'b1;
    end

    wire attached=locked && rst_n && ready && enabled;
    // While detached, present sustained SE0 internally to clear EP0 without
    // polling the cable or driving it. A real host reset leaves the pull-up on.
    usb_link link(.clk(clk),.rst_n(rst_n),.line(attached ? {dm,dp} : 2'b00),
        .drive(drive),.oe(oe),.ready(ready),.address(address),
        .configured(configured),.bus_reset(bus_reset),.rx_valid(rx_valid),
        .rx_len(len),.rx_packet(packet),.tx_fault());
    assign dp = attached && oe ? drive[0] : 1'bz;
    assign dm = attached && oe ? drive[1] : 1'bz;
    assign dm_pull = attached ? 1'b1 : 1'bz;

    reg saw_setup, saw_reset, last_reset;
    always @(posedge clk) begin
        last_reset<=bus_reset;
        if (!attached) begin saw_setup<=0; saw_reset<=0; end
        else begin
            if (!last_reset && bus_reset) saw_reset<=1;
            if (rx_valid && len==3 && packet[7:0]==8'h2d) saw_setup<=1;
        end
    end
    assign led_n=~{configured && attached,(|address) && attached,saw_setup,
                   saw_reset,attached,rst_n && ready && armed};
endmodule
`default_nettype wire
