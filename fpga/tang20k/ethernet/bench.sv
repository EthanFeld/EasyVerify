`default_nettype none
// A board-only challenge source, fault injector and checker. The only
// feedback into ev_eth_link is a delayed view of its Manchester pair.
module ethernet_bench (
    input wire clk, rst_n, start,
    input wire [7:0] token,
    output reg busy, done,
    output wire [119:0] report,
    output wire [5:0] led_n
);
    reg [7:0] challenge, flips;
    reg [1:0] packet;
    reg [10:0] written, received;
    reg [15:0] first_size, recovery_size;
    reg [2:0] rejected;
    reg sent, accepted, finalizing, first_ok, bad_ok, recovery_ok, failed;
    reg [17:0] watchdog;
    wire [10:0] body_len = packet==0 ? 11'd15+{6'b0,challenge[4:0]} :
                           packet==1 ? 11'd64 : 11'd1514;
    wire [10:0] padded_len = packet==0 ? 11'd60 : body_len;

    function automatic [7:0] octet(input [10:0] idx, input [1:0] which, input [7:0] key);
        case (idx)
            0,6: octet=8'h02;
            1,2,3,4,7,8,9: octet=0;
            5: octet=8'h01;
            10: octet=8'h02;
            11: octet=key;
            12: octet=8'h88;
            13: octet=8'hb5;
            default: octet=key ^ idx[7:0] ^ {3'b000,idx[10:8],which};
        endcase
    endfunction

    wire ready, fault, link_up, tx_ready, tx_error;
    wire tx_valid=busy && !sent;
    wire [7:0] tx_data=octet(written,packet,challenge);
    wire tx_last=written==body_len-1'b1;
    wire [7:0] rx_data;
    wire [10:0] rx_length;
    wire [2:0] rx_reason;
    wire rx_valid, rx_first, rx_last, rx_good, rx_bad;
    wire [1:0] tx_pair;
    reg [1:0] rx_pair;
    reg [12:0] active_ticks;
    // Invert both halves of FCS bit 0 on the middle frame. The Manchester
    // transition remains valid, so the only intended error is a bad FCS.
    wire invert=packet==1 && active_ticks>=3456 && active_ticks<3462 && tx_pair!=0;
    always @(posedge clk) begin
        if (!rst_n) begin
            active_ticks<=0;
            rx_pair<=0;
        end else begin
            active_ticks<=tx_pair==0 ? 13'd0 : active_ticks+1'b1;
            rx_pair<=invert ? ~tx_pair : tx_pair;
        end
    end

    // Digest only delivered bytes. Use eight clocks of backpressure for
    // each byte to exercise the receive queue, including across rx_last.
    reg [31:0] crc;
    reg [7:0] data;
    reg [3:0] bits;
    wire rx_ready=bits==0;
    ev_eth_link link (
        .clk(clk),.rst_n(rst_n),.tx_pair(tx_pair),.rx_pair(rx_pair),
        .ready(ready),.fault(fault),.link_up(link_up),
        .tx_data(tx_data),.tx_last(tx_last),.tx_valid(tx_valid),
        .tx_ready(tx_ready),.tx_error(tx_error),
        .rx_data(rx_data),.rx_length(rx_length),.rx_first(rx_first),.rx_last(rx_last),
        .rx_valid(rx_valid),.rx_ready(rx_ready),.rx_good(rx_good),
        .rx_bad(rx_bad),.rx_reason(rx_reason)
    );

    wire [7:0] expected=received<body_len ? octet(received,packet,challenge) : 8'b0;
    wire [7:0] status={!busy,failed,fault,recovery_ok,bad_ok,first_ok,link_up,ready};
    assign report={flips,~crc,recovery_size,first_size,5'b0,rejected,status,challenge,24'h455645};
    assign led_n=~{failed,status==8'h9f,ready,recovery_ok,bad_ok,first_ok};

    always @(posedge clk) begin
        if (!rst_n || (start && !busy)) begin
            // The silent power-on run uses challenge zero.
            challenge<=rst_n ? token : 8'd0;
            busy<=1;
            done<=0;
            packet<=0;
            sent<=0;
            accepted<=0;
            finalizing<=0;
            failed<=0;
            written<=0;
            received<=0;
            first_size<=0;
            recovery_size<=0;
            first_ok<=0;
            bad_ok<=0;
            recovery_ok<=0;
            rejected<=0;
            flips<=0;
            watchdog<=0;
            bits<=0;
            data<=0;
            crc<=32'hffffffff;
        end else begin
            done<=0;
            if (busy) begin
                watchdog<=watchdog+1'b1;
                if (invert) flips<=flips+1'b1;
                if (tx_ready && tx_valid) begin
                    sent<=tx_last;
                    written<=written+1'b1;
                end
                if (rx_good || rx_bad) begin
                    if (!sent || accepted || (rx_good && rx_bad)) failed<=1;
                    if (packet==1) begin
                        rejected<=rx_reason;
                        bad_ok<=rx_bad && rx_reason==6 && flips==6;
                        if (!rx_bad || rx_reason!=6 || flips!=6) failed<=1;
                        packet<=2;
                        sent<=0;
                        written<=0;
                    end else begin
                        accepted<=rx_good;
                        if (!rx_good || rx_reason!=0) failed<=1;
                    end
                end
                if (rx_valid && (!accepted || packet==1 || finalizing)) failed<=1;
                if (rx_valid && rx_ready) begin
                    if (rx_data!=expected || rx_length!=padded_len ||
                        rx_first!=(received==0) || rx_last!=(received==padded_len-1'b1))
                        failed<=1;
                    received<=received+1'b1;
                    data<=rx_data;
                    bits<=8;
                    finalizing<=rx_last;
                end
                if (bits!=0) begin
                    data<=data>>1;
                    crc<=(crc>>1) ^ ((crc[0]^data[0]) ? 32'hedb88320 : 32'd0);
                    bits<=bits-1'b1;
                    if (bits==1 && finalizing) begin
                        finalizing<=0;
                        accepted<=0;
                        received<=0;
                        if (packet==0) begin
                            first_size<={5'd0,received};
                            first_ok<=!failed && received==60;
                            packet<=1;
                            written<=0;
                            sent<=0;
                        end else begin
                            recovery_size<={5'd0,received};
                            recovery_ok<=!failed && received==1514;
                            busy<=0;
                            done<=1;
                        end
                    end
                end
                if (fault || tx_error || &watchdog) begin
                    failed<=1;
                    busy<=0;
                    done<=1;
                end
            end
        end
    end
endmodule
`default_nettype wire
