`default_nettype none

// One transition describes one slot opportunity. Only an accepted request
// vector advances the external phase. Inputs can change on every step.
module service #(parameter D=4, N=1<<D) (
    input wire clk, accept, freeze,
    input wire [N-1:0] requests,
    input wire [D-1:0] choose_watch,
    output wire [N-1:0] grants,
    output reg [D-1:0] phase, watch,
    output reg [D:0] misses,
    output wire ok, starved, last_chance
);
    wire [2*N-1:1] pending, permit;
    assign pending[2*N-1:N] = requests;
    assign grants = permit[2*N-1:N];
    assign permit[1] = 1;
    for (genvar i=1; i<N; i=i+1) begin : node
        localparam H = D+1-$clog2(i+1);
        grant_cell rule(pending[2*i],pending[2*i+1],phase[H-1],
            permit[i],pending[i],permit[2*i],permit[2*i+1]);
    end

    // Independent flat oracle. No replay of the path to or from the root.
    wire [N-1:0] earlier;
    wire [D-1:0] rank = watch ^ phase;
    for (genvar j=0; j<N; j=j+1) begin : compare_rank
        localparam [D-1:0] ID=j;
        assign earlier[j] = requests[j] && ((ID ^ phase) < rank);
    end
    wire exact = grants[watch] == (requests[watch] && !(|earlier));
    wire one_or_none = (grants & (grants-1'b1)) == 0;
    wire safe = exact && one_or_none && (grants & ~requests)==0 &&
                (|grants)==(|requests) && pending[1]==(|requests);

    reg init=1;
    always @(posedge clk) begin
        init <= 0;
        if (init) begin
            watch <= choose_watch;
            phase <= 0;
            misses <= 0;
        end else if (accept) begin
            if (!freeze) phase <= phase+1'b1;
            if (!requests[watch] || grants[watch]) misses <= 0;
            else misses <= misses+1'b1;
        end
    end

    // Distance from the slot AFTER watch last had top priority, modulo N.
    // At phase==watch a persistent requester must win, so the count resets
    // on the same transition as distance wraps back to zero.
    wire [D-1:0] distance = phase-watch-1'b1;
    assign starved = !init && misses>=N;
    assign last_chance = !init && accept && misses==N-1 && grants[watch];
    assign ok = init || (safe && misses<={1'b0,distance} && !starved);
endmodule

`default_nettype wire
