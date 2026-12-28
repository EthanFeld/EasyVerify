`default_nettype none

// Streaming full-duplex Ethernet MAC for the EasyVerify bit interface.
// Frame bytes include both addresses and length/type, but exclude the
// preamble, delimiter and FCS. Client data and bits are LSB first.
// enable gates admission only. A started transmission cannot be paused.
module ev_eth_tx (
    input  wire       clk, rst_n,
    input  wire [7:0] tx_data,
    input  wire       tx_valid, tx_last,
    output wire       tx_ready,
    input  wire       enable,
    output reg        tx_error,
    output wire       bit_valid, bit_data,
    output wire       busy
);
    localparam [1:0] IDLE=0, PREAMBLE=1, BODY=2, FCS=3;
    reg [1:0] state;
    reg [2:0] phase;
    reg [5:0] index;
    reg [9:0] gap;
    reg [7:0] octet;
    reg [10:0] length;
    reg [31:0] crc;
    reg last, poison, drain;

    wire body_bit = octet[index[2:0]];
    // Reflected Ethernet CRC-32, from destination address through pad.
    wire [31:0] next_crc = {1'b0,crc[31:1]} ^
        ((crc[0] ^ body_bit) ? 32'hedb88320 : 32'b0);
    wire need_octet = state==BODY && phase==5 && index==7 && !last && length<1514;
    assign bit_valid = state!=IDLE;
    assign busy = bit_valid || gap!=0 || drain;
    assign tx_ready = rst_n && (drain || (enable && !busy) || need_octet);
    // Seven 55 octets and D5 have one exception to the alternating pattern.
    // Invalid input gets deliberately incorrect FCS bit zero, even after padding.
    assign bit_data = state==PREAMBLE ? (!index[0] || index==63) :
                      state==BODY ? body_bit :
                      state==FCS ? (!crc[0] ^ (poison && index==0)) : 1'b0;

    always @(posedge clk) begin
        if (!rst_n) begin
            state<=IDLE;
            phase<=0;
            index<=0;
            gap<=0;
            octet<=0;
            length<=0;
            crc<=32'hffffffff;
            last<=0;
            poison<=0;
            drain<=0;
            tx_error<=0;
        end else begin
            tx_error<=0;
            if (gap!=0) gap<=gap-1'b1;
            if (drain && tx_valid && tx_last) drain<=0;
            if (state==IDLE) begin
                if (!drain && tx_ready && tx_valid) begin
                    state<=PREAMBLE;
                    index<=0;
                    phase<=0;
                    length<=1;
                    octet<=tx_data;
                    last<=tx_last;
                    poison<=0;
                    crc<=32'hffffffff;
                end
            end else if (phase!=5) phase<=phase+1'b1;
            else begin
                phase<=0;
                index<=index+1'b1;
                case (state)
                    PREAMBLE: if (index==63) begin
                        index<=0;
                        state<=BODY;
                    end
                    BODY: begin
                        crc<=next_crc;
                        if (index==7) begin
                            index<=0;
                            if (need_octet && tx_valid) begin
                                length<=length+1'b1;
                                octet<=tx_data;
                                last<=tx_last;
                            end else begin
                                // Missing the next byte, ending before
                                // the header is complete, or exceeding MTU.
                                if (!poison && (!last || length<14)) begin
                                    tx_error<=1;
                                    poison<=1;
                                    drain<=!last;
                                end
                                if (length<60) begin
                                    length<=length+1'b1;
                                    octet<=0;
                                    last<=1;
                                end else state<=FCS;
                            end
                        end
                    end
                    FCS: begin
                        crc<={1'b0,crc[31:1]};
                        if (index==31) begin
                            state<=IDLE;
                            // One idle acceptance clock plus 575 hold
                            // clocks guarantee 96 entire six-clock cells.
                            gap<=575;
                        end
                    end
                    default: state<=IDLE;
                endcase
            end
        end
    end
endmodule

// bit_valid is a pulse on each recovered bit, no shared transmitter clock.
// frame_end must follow the final bit. Provisional bytes include padding.
// Commit only on rx_good. On a bad frame discard the complete prefix.
module ev_eth_rx (
    input  wire       clk, rst_n,
    input  wire       bit_valid, bit_data,
    input  wire       frame_end, code_error,
    output reg  [7:0] rx_data,
    output reg        rx_valid, rx_first,
    output reg        rx_good, rx_bad,
    output reg  [2:0] rx_reason,
    output reg [10:0] rx_length
);
    localparam [2:0] GOOD=0, NO_SFD=1, BAD_CODE=2, PARTIAL=3,
                     RUNT=4, OVERSIZE=5, BAD_FCS=6;
    reg synced, invalid;
    reg [38:0] shift;
    reg [2:0] position;
    reg [10:0] count;
    reg [31:0] crc;

    // Accept the suffix 55 55 55 55 D5 at any bit offset. Reuse this
    // same shift register as a four-byte FCS guard plus seven bits.
    wire delimiter = {bit_data,shift}==40'hd555555555;
    wire [2:0] verdict =
         (invalid || code_error || bit_valid) ? BAD_CODE :
         !synced      ? NO_SFD :
         position!=0  ? PARTIAL :
         count<64     ? RUNT :
         count>1518   ? OVERSIZE :
         crc!=32'hdebb20e3 ? BAD_FCS : GOOD;

    always @(posedge clk) begin
        if (!rst_n) begin
            synced<=0;
            invalid<=0;
            shift<=0;
            position<=0;
            count<=0;
            crc<=32'hffffffff;
            rx_data<=0;
            rx_valid<=0;
            rx_first<=0;
            rx_good<=0;
            rx_bad<=0;
            rx_reason<=GOOD;
            rx_length<=0;
        end else begin
            rx_good<=0;
            rx_bad<=0;
            rx_valid<=0;
            rx_first<=0;
            if (frame_end) begin
                rx_reason<=verdict;
                rx_good<=verdict==GOOD;
                rx_bad<=verdict!=GOOD;
                rx_length<=count>=4 ? count-11'd4 : 11'd0;
                synced<=0;
                invalid<=0;
                shift<=0;
                position<=0;
                count<=0;
                crc<=32'hffffffff;
            end else begin
                if (code_error) invalid<=1;
                if (bit_valid) begin
                    shift<={bit_data,shift[38:1]};
                    if (!synced) begin
                        if (delimiter) synced<=1;
                    end else begin
                        // Include the four FCS bytes. A valid codeword
                        // has the same uncomplemented residue for any data.
                        crc<={1'b0,crc[31:1]} ^
                            ((crc[0]^bit_data) ? 32'hedb88320 : 32'b0);
                        position<=position+1'b1;
                        if (position==7) begin
                            if (count<1519) count<=count+1'b1;
                            if (count>=4 && count<1518) begin
                                rx_valid<=1;
                                rx_first<=count==4;
                                rx_data<=shift[7:0];
                            end
                        end
                    end
                end
            end
        end
    end
endmodule
`default_nettype wire
