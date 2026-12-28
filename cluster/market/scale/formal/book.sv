`default_nettype none
// A leaf contributes a single level on just one side. Use the actual
// order line encoding (aggression, activity), decoded back to a level.
module leaf(input wire held,input wire [1:0] raw,input wire grant_bid,grant_ask,
            output wire ok);
    wire [1:0] level=raw==3 ? 0 : raw;
    wire [1:0] send={level==2,level!=0};
    wire [1:0] bid=held ? 0 : send;
    wire [1:0] ask=held ? send : 0;
    wire purchase=grant_bid && |bid;
    wire sale=grant_ask && |ask;
    assign ok=!(|bid && |ask) && (bid[1]+bid[0])==(held?0:level) &&
        (ask[1]+ask[0])==(held?level:0) && !(purchase && sale) &&
        (!purchase || (!held && level!=0)) && (!sale || (held && level!=0));
endmodule

// Inductive step for *any* node height h=bit_index+1. IDs and winner
// labels are ghost state. The physical tree only sends a two-bit level.
module merge_step(
    input wire [3:0] bit_index,
    input wire [15:0] phase, prefix, left_tail, right_tail, probe_tail,
    input wire [1:0] left_raw,right_raw,probe_raw,
    input wire grant,probe_side,
    output wire [15:0] winner,
    output wire [1:0] level,down,
    output wire rank_ok, route_ok, dominance, maximal_tie
);
    `include "tables.vh"
    wire [1:0] left=left_raw==3 ? 0 : left_raw;
    wire [1:0] right=right_raw==3 ? 0 : right_raw;
    wire [1:0] probe=probe_raw==3 ? 0 : probe_raw;
    wire [15:0] bit_mask=16'd1<<bit_index;
    wire [15:0] lower=bit_mask-1'b1;
    wire [15:0] common=prefix&~(bit_mask|lower);
    wire [15:0] a=common|(left_tail&lower);
    wire [15:0] b=common|bit_mask|(right_tail&lower);
    wire [15:0] q=common|(probe_side?bit_mask:16'd0)|(probe_tail&lower);
    wire [3:0] merge=route({phase[bit_index],left,right});
    assign level=merge[3:2];
    assign winner=merge[1]?b:a;
    assign down=grant?merge[1:0]:0;

    // Independently order the full 16-bit XOR ranks, including the
    // arbitrary high prefix shared by both child champions.
    wire right_beats_left=right>left || (right==left && (b^phase)<(a^phase));
    wire nonempty=left!=0 || right!=0;
    assign rank_ok=level==(left>right?left:right) &&
        (!nonempty || winner==(right_beats_left?b:a));
    assign route_ok=down==(!grant || !nonempty ? 0 : right_beats_left?2:1)
        && (!down[0] || (left!=0 && winner==a))
        && (!down[1] || (right!=0 && winner==b));

    // Induction hypothesis: the champion of the child's nonempty set
    // dominates an arbitrary active descendant q. Prove this property
    // survives the merge even if the other child wins.
    wire [1:0] child=probe_side?right:left;
    wire [15:0] child_id=probe_side?b:a;
    wire child_ok=probe!=0 &&
        (child>probe || (child==probe && (child_id^phase)<=(q^phase)));
    assign dominance=!child_ok || level>probe ||
        (level==probe && (winner^phase)<=(q^phase));
    assign maximal_tie=grant && bit_index==15 && left==2 && right==2 &&
        right_tail==16'hffff && winner==16'hffff && down==2;
endmodule

// Two inductively correct trees deliver their champions. Their active
// leaf sets are disjoint, hence both nonempty implies distinct IDs.
module settlement(
    input wire [1:0] bid_raw,ask_raw,
    input wire [15:0] bid_id,ask_id,
    input wire [3:0] offset,
    output wire [1:0] code,grants,
    output wire [7:0] price,
    output wire paired,limits,balanced
);
    `include "tables.vh"
    wire [7:0] mid=offset<=8?96+offset:100;
    wire [1:0] bid=bid_raw==3?0:bid_raw;
    wire [1:0] ask=ask_raw==3?0:ask_raw;
    assign {code,grants}=clear_market({bid,ask});
    assign price=code==0?0:mid+code-2;
    wire [7:0] bid_limit=bid==2?mid+1:mid-1;
    wire [7:0] ask_limit=ask==2?mid-1:mid+1;
    wire crossable=bid!=0 && ask!=0 && bid_limit>=ask_limit;
    wire disjoint=bid==0 || ask==0 || bid_id!=ask_id;
    wire purchase=grants[0] && bid!=0;
    wire sale=grants[1] && ask!=0;
    assign paired=grants==(crossable?3:0) && (code!=0)==crossable &&
        (!disjoint || !crossable || (purchase && sale && bid_id!=ask_id));
    assign limits=crossable ? (price>=95 && price<=105 &&
        price<=bid_limit && price>=ask_limit &&
        {price,1'b0}==bid_limit+ask_limit) : price==0;
    wire [7:0] debit=purchase?price:0;
    wire [7:0] credit=sale?price:0;
    assign balanced=purchase==sale && debit==credit;
endmodule
`default_nettype wire
