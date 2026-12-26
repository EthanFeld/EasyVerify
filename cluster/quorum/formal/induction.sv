`default_nettype none
module induction(
    input wire [2:0] va, vb, ga, gb, lost,
    input wire [1:0] rest, up,
    input wire permit,
    output wire base_ok, merge_ok, root_ok, overlap_ok, cutoff_ok,
    output wire commit_then_abort, split, half_suppressed,
    output wire [2:0] left_rx, right_rx, after_left, after_right
);
    // Combinational functions from execution of the packed words.
    `include "tables.vh"

    function automatic ready(input [2:0] v);
        ready = (v[0] & v[1]) | (v[1] & v[2]) | (v[2] & v[0]);
    endfunction

    function automatic two(input [2:0] v);
        two = v==3 || v==5 || v==6;
    endfunction

    // Direct specification, independent of the firmware's control flow.
    function automatic post(input [2:0] v, input p, input [2:0] g);
        post = p ? (two(g) && ((g & ~v)==0) && (v!=7 || g==3)) : g==0;
    endfunction

    // Pick an arbitrary shard. r means every OTHER shard in its subtree
    // has a quorum. Grant behavior is unconstrained on an illegal permit.
    function automatic contract(input [2:0] v, input r, p, u, input [2:0] g);
        contract = (u==(r & ready(v))) && ((p && !u) || post(v,p,g));
    endfunction

    // One shard, including replica TX and RX semantics, with no other shards.
    function automatic [3:0] observe(input [2:0] v, input p);
        reg [1:0] a, b, c;
        reg [3:0] decision;
        begin
            a=leaf({v[0],1'b0});
            b=leaf({v[1],1'b0});
            c=leaf({v[2],1'b0});
            decision=coordinator({c[0],b[0],a[0],p});
            a=leaf({v[0],decision[1]});
            b=leaf({v[1],decision[2]});
            c=leaf({v[2],decision[3]});
            observe={c[1],b[1],a[1],decision[0]};
        end
    endfunction
    wire [3:0] shard=observe(va,permit);
    assign base_ok = leaf({va[0],permit})=={permit,va[0]} &&
                     contract(va,1'b1,permit,shard[0],shard[3:1]) &&
                     (shard[0] || shard[3:1]==0);

    // A and B each have an arbitrary observed shard. up, ga, gb are free.
    // Only the two child contracts constrain these observations.
    wire a=rest[0] & ready(va);
    wire b=rest[1] & ready(vb);
    wire [2:0] relay_out=relay({up[1],up[0],permit});
    wire join_hyp=contract(va,rest[0],relay_out[1],up[0],ga) &&
                  contract(vb,rest[1],relay_out[2],up[1],gb);
    wire join_post=contract(va,rest[0] & b,permit,relay_out[0],ga) &&
                   contract(vb,rest[1] & a,permit,relay_out[0],gb) &&
                   ((permit && !relay_out[0]) || relay_out[2:1]=={2{permit}});
    assign merge_ok = !join_hyp || join_post;

    // The root has no incoming permission. It must close both contracts
    // with the same decision and force the postcondition on both sides.
    wire [1:0] d=decide(up);
    wire root_hyp=contract(va,rest[0],d[0],up[0],ga) &&
                  contract(vb,rest[1],d[1],up[1],gb);
    assign root_ok = !root_hyp ||
                    (d=={2{a & b}} && post(va,a & b,ga) && post(vb,a & b,gb));
    // Check this implication on the mutated root only. The children still
    // obey the unmodified contracts at arbitrary heights.
    assign half_suppressed = !(root_hyp && a && b) ||
                             (d==2'b01 && post(va,1'b1,ga) && gb==0);

    // Reinterpret A and B as two rows for the same shard. No relation
    // between rows is assumed for readiness here or in the rest of the tree.
    assign overlap_ok = !(a && b && post(va,a,ga) && post(vb,b,gb)) || |(ga & gb);

    // Lose either member of a remote two-vote quorum while all other shards
    // remain healthy. Observe any different shard va before and after.
    wire drop = two(vb) && (lost==1 || lost==2 || lost==4) && |(vb & lost);
    wire before_ok = ready(va) && post(va,ready(vb),ga);
    wire after_ok = post(va,ready(vb & ~lost),gb);
    assign cutoff_ok = !(drop && before_ok && after_ok) || (two(ga) && gb==0);

    // Existence checks use actual tables exclusively, no abstract contracts.
    function automatic [5:0] two_shards(input [2:0] x, y);
        reg [3:0] l, r;
        reg [1:0] decision;
        begin
            l=observe(x,0);
            r=observe(y,0);
            decision=decide({r[0],l[0]});
            l=observe(x,decision[0]);
            r=observe(y,decision[1]);
            two_shards={r[3:1],l[3:1]};
        end
    endfunction
    assign {right_rx,left_rx}=two_shards(va,vb);
    assign {after_right,after_left}=two_shards(va,vb & ~lost);
    assign commit_then_abort = drop && post(va,1'b1,left_rx) &&
                               post(vb,1'b1,right_rx) && {after_right,after_left}==0;
    assign split = ready(va) && ready(vb) && (|left_rx != |right_rx);
endmodule
`default_nettype wire
