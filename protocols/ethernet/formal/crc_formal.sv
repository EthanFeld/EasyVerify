`default_nettype none
// A two-sample miter. The first sample can be ANY register valuation of
// either MAC, including arbitrary CRC prefixes. The second checks the edge.
module crc_formal(
    input wire clk, rst_n, pair,
    input wire [7:0] tx_data,
    input wire tx_valid, tx_last, enable,
    input wire in_valid, in_data, in_end, in_error,
    output wire step_ok, stream_ok,
    output wire entered, finished, poisoned
);
    localparam BODY=2, FCS=3;
    localparam [31:0] SEED=32'hffffffff, RESIDUE=32'hdebb20e3;

    // Independent convention. Shift toward the MSB with the normal-order
    // generator, converting the register orientation only at the boundary.
    function [31:0] reverse(input [31:0] x);
        integer k;
        for (k=0;k<32;k=k+1) reverse[k]=x[31-k];
    endfunction
    function [31:0] advance(input [31:0] c, input d);
        reg [31:0] v;
        begin
            v=reverse(c);
            advance=reverse((v<<1) ^ ((v[31] ^ d) ? 32'h04c11db7 : 0));
        end
    endfunction

    wire [31:0] tc, rc;
    wire [1:0] state;
    wire [2:0] phase, position, reason;
    wire [5:0] idx;
    wire [7:0] octet;
    wire [10:0] count;
    wire busy, active, serial, poison, synced, invalid, good, bad;
    ev_eth_tx sender(.clk(clk), .rst_n(rst_n), .tx_data(tx_data),
        .tx_valid(tx_valid), .tx_last(tx_last), .enable(enable),
        .busy(busy), .bit_valid(active), .bit_data(serial),
        .p_crc(tc), .p_state(state), .p_phase(phase), .p_index(idx),
        .p_octet(octet), .p_poison(poison));

    // Free RX signals for the universal step check. In paired mode we
    // transfer exactly the emitted serial bit at the end of its cell.
    wire valid = pair ? active && phase==5 : in_valid;
    wire data = pair ? serial : in_data;
    wire ending = !pair && in_end;
    wire error = !pair && in_error;
    ev_eth_rx receiver(.clk(clk), .rst_n(rst_n),
        .bit_valid(valid), .bit_data(data), .frame_end(ending), .code_error(error),
        .rx_good(good), .rx_bad(bad), .rx_reason(reason),
        .p_crc(rc), .p_synced(synced), .p_invalid(invalid),
        .p_count(count), .p_position(position));

    wire body_bit = octet[idx[2:0]];
    wire admit = tx_valid && enable && !busy;
    wire well_framed = synced && !invalid && !error && !valid &&
                       position==0 && count>=64 && count<=1518;
    reg [31:0] expect_tx, expect_rx;
    reg bits_ok, check_fcs, accept, end_event;
    always @(posedge clk) begin
        expect_tx<=!rst_n || admit ? SEED :
            phase==5 && state==BODY ? advance(tc,body_bit) :
            phase==5 && state==FCS ? tc>>1 : tc;
        expect_rx<=!rst_n || ending ? SEED :
            synced && valid ? advance(rc,data) : rc;
        bits_ok<=active==(state!=0) && (state!=BODY || serial==body_bit) &&
            (state!=FCS || serial==(!tc[0] ^ (poison && idx==0)));
        check_fcs<=rst_n && ending && well_framed;
        accept<=rst_n && ending && well_framed && rc==RESIDUE;
        end_event<=rst_n && ending;
    end
    assign step_ok = bits_ok && tc==expect_tx && rc==expect_rx &&
        good==accept && bad==(end_event && !accept) &&
        (!check_fcs || reason==(accept ? 0 : 6));

    // During FCS, after i bits, RX XOR TX depends only on i and poison.
    // The TX register has shifted out i low bits. The injected bit is its
    // complemented LSB except on the first bit of a poisoned frame.
    wire [31:0] delta [0:31];
    assign delta[0]=0;
    assign delta[1]=advance(0,!poison);
    genvar i;
    generate for (i=2;i<32;i=i+1) begin: masks
        assign delta[i]=advance(delta[i-1],1'b1);
    end endgenerate
    wire body = synced && state==BODY && phase<6 && idx<8 && rc==tc;
    wire fcs = synced && state==FCS && phase<6 && idx<32 &&
        (tc & ~(SEED>>idx[4:0]))==0 && (rc ^ tc)==delta[idx[4:0]];

    reg was_body, was_fcs, old_poison, byte_end, last_fcs;
    reg [2:0] next_phase;
    reg [5:0] next_index;
    always @(posedge clk) begin
        was_body<=pair && rst_n && body;
        was_fcs<=pair && rst_n && fcs;
        old_poison<=poison;
        byte_end<=idx==7 && phase==5;
        last_fcs<=idx==31 && phase==5;
        next_phase<=phase==5 ? 0 : phase+1'b1;
        next_index<=phase==5 ? idx+1'b1 : idx;
    end
    assign entered = was_body && byte_end && fcs && idx==0 && phase==0;
    wire continued = body && phase==next_phase && idx==(byte_end ? 0 : next_index);
    wire shifted = fcs && phase==next_phase && idx==next_index && poison==old_poison;
    wire complete = state==0 && tc==0 && rc==RESIDUE;
    assign finished = was_fcs && last_fcs && !old_poison && complete;
    assign poisoned = was_fcs && last_fcs && old_poison &&
        state==0 && tc==0 && rc!=RESIDUE;
    assign stream_ok = (!was_body || continued || entered) &&
        (!was_fcs || (last_fcs ? finished || poisoned : shifted));
endmodule
`default_nettype wire
