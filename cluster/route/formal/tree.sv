`default_nettype none

// A registered drive at t reaches the input of the consuming instruction
// at t+3, t+4 or t+5. Each direction can change taps independently.
module delay_line(input wire clk, line, input wire [1:0] tap, output wire pin);
    reg meta,synced,d4,d5;
    always @(posedge clk) begin
        meta <= line;
        synced <= meta;
        d4 <= synced;
        d5 <= d4;
    end
    assign pin = tap==0 ? synced : tap==1 ? d4 : d5;
endmodule

// A complete, smaller tree. Use actual core state and resolved wires.
module tree #(parameter D=1, N=1<<D, M=2*N-1) (
    input wire clk, damaged,
    input wire [N-1:0] requests,
    input wire [D-1:0] phase,
    input wire [2*M-1:0] skew,
    input wire [4*M-1:0] taps,
    input wire [M:1] idle,
    input wire [8*M-1:0] noise,
    output wire ok, silent_wrong,
    output wire [N-1:0] actual,expected
);
    localparam FINISH=2*D+1+16*D+2;
    reg [7:0] cycle=0;
    reg [N-1:0] req;
    reg [D-1:0] priority_bits;
    reg [2*M-1:0] offsets;
    always @(posedge clk) begin
        cycle <= cycle+1'b1;
        if (cycle==0) begin
            req <= requests;
            priority_bits <= phase;
            offsets <= skew;
        end
    end

    wire [7:0] launch[1:M],rx[1:M];
    wire [3:0] pins[1:M],value[1:M],oe[1:M];
    wire [M:1] conflict,done,fault,clean,ready;
    for (genvar k=1; k<=M; k=k+1) begin : node
        localparam H=D+1-$clog2(k+1);
        wire [7:0] extra=noise[8*(k-1)+:8];
        wire [7:0] tx;
        if (k==1) begin
            assign launch[k]=D+1;
            assign pins[k][0]=0;
            assign conflict[k]=0;
        end else begin
            localparam P=k/2, SIDE=1+k%2;
            wire [1:0] offset=offsets[2*(k-1)+:2];
            assign launch[k]=launch[P]+(offset==0 ? -1 : offset==1 ? 1 : 0);
            wire line=oe[k][0] ? value[k][0] :
                      oe[P][SIDE] ? value[P][SIDE] : idle[k];
            assign conflict[k]=oe[k][0] && oe[P][SIDE];
            delay_line up(clk,line,taps[4*(k-1)+:2],pins[P][SIDE]);
            delay_line down(clk,line,taps[4*(k-1)+2+:2],pins[k][0]);
        end
        if (k<N) begin
            assign tx=extra;
            assign pins[k][3]=(damaged && k==1) ? 1'b0 : priority_bits[H-1];
            assign clean[k]=1;
        end else begin
            assign tx={extra[7:1],req[k-N]};
            assign pins[k][3:1]=0;
            assign actual[k-N]=rx[k][0];
            assign clean[k]=(rx[k][7:1]==0);
        end
        ev_core #(.H(H)) chip(.clk(clk),.rst_n(cycle!=0),
            .wr(1'b0),.wr_addr(6'd0),.wr_data(32'd0),
            .start(cycle==launch[k]),.chain(1'b0),.tx(tx),.pins(pins[k]),
            .value(value[k]),.oe(oe[k]),.rx(rx[k]),.pc(),.running(),
            .done(done[k]),.fault(fault[k]),.retire());
        assign ready[k] = done[k]==(cycle>=launch[k]+16*D+2);
    end

    // Flat specification independent of the cell used in the role proof.
    for (genvar j=0; j<N; j=j+1) begin : winner
        wire [N-1:0] higher;
        for (genvar i=0; i<N; i=i+1) begin : compare
            assign higher[i]=req[i] && (i^priority_bits)<(j^priority_bits);
        end
        assign expected[j]=req[j] && !(|higher);
    end
    reg failed=0;
    wire safe = !(|conflict) && !(|fault) && (&ready);
    always @(posedge clk)
        if (cycle!=0 && !safe) failed <= 1;
    wire complete=cycle==FINISH && !failed && safe && (&clean) && (&done);
    assign ok = complete && actual==expected;
    assign silent_wrong = complete && actual!=expected && |actual &&
                          (actual & (actual-1'b1))==0 && (actual & ~req)==0;
endmodule

`default_nettype wire
