`default_nettype none
// Lift one row of the packed role tables to a full two-sided auction.
// phase bit 0 resolves sibling ties, then bit 1 and finally bit 2.
module market(
    input wire [7:0] held,
    input wire [15:0] orders,
    input wire [2:0] phase,
    input wire [3:0] offset,
    output wire [7:0] purchases, sales, after_hold, eligible,
    output wire [1:0] code,
    output wire [6:0] price,
    output wire paired, allocation, limits, conserved, spread
);
    `include "tables.vh"
    // All nine references and all three strengths are reachable. Decode
    // extra bit patterns to legal values instead of excluding SAT inputs.
    wire [6:0] mid=offset<=8 ? 7'd96+offset : 7'd100;
    wire [1:0] level[0:7];
    wire [1:0] bids[1:15],asks[1:15];
    wire [15:1] buy,sell;
    wire [7:0] high_bid,low_ask,any_bid,any_ask;
    for(genvar j=0;j<8;j=j+1) begin: quotes
        wire [1:0] want=orders[2*j+:2];
        assign level[j]=want==3 ? 0 : want;
        assign bids[8+j]=held[j] ? 0 : level[j];
        assign asks[8+j]=held[j] ? level[j] : 0;
        assign any_bid[j]=!held[j] && level[j]!=0;
        assign any_ask[j]=held[j] && level[j]!=0;
        assign high_bid[j]=!held[j] && level[j]==2;
        assign low_ask[j]=held[j] && level[j]==2;
    end
    for(genvar n=1;n<8;n=n+1) begin: tree
        localparam P=n>=4 ? 0 : n>=2 ? 1 : 2;
        wire [3:0] b=route({phase[P],bids[2*n],bids[2*n+1]});
        wire [3:0] a=route({phase[P],asks[2*n],asks[2*n+1]});
        assign bids[n]=b[3:2];
        assign asks[n]=a[3:2];
        assign buy[2*n]=buy[n] && b[0];
        assign buy[2*n+1]=buy[n] && b[1];
        assign sell[2*n]=sell[n] && a[0];
        assign sell[2*n+1]=sell[n] && a[1];
    end
    assign {code,sell[1],buy[1]}=clear_market({bids[1],asks[1]});
    assign purchases=buy[15:8];
    assign sales=sell[15:8];
    assign price=code==0 ? 0 : mid+code-2;
    assign after_hold=held^purchases^sales;

    // Independent flat rule. Compare actual limit prices, then XOR ranks.
    wire [6:0] top_bid=(|high_bid) ? mid+1 : mid-1;
    wire [6:0] top_ask=(|low_ask) ? mid-1 : mid+1;
    wire crossing=(|any_bid) && (|any_ask) && top_bid>=top_ask;
    wire [7:0] fill=purchases|sales;
    wire [7:0] top,ideal,protected_fill,improvement;
    wire [3:0] shares_before[0:8],shares_after[0:8];
    wire [11:0] net[0:8];
    assign shares_before[0]=0;
    assign shares_after[0]=0;
    assign net[0]=0;
    for(genvar j=0;j<8;j=j+1) begin: rule
        localparam [2:0] J=j;
        wire [6:0] limit_price=(held[j]^(level[j]==2)) ? mid+1 : mid-1;
        assign top[j]=level[j]!=0 && limit_price==(held[j]?top_ask:top_bid);
        assign eligible[j]=top[j] && crossing;
        wire [7:0] ahead;
        for(genvar k=0;k<8;k=k+1) begin: ranks
            localparam [2:0] K=k;
            assign ahead[k]=(held[j]==held[k]) && top[k] && (K^phase)<(J^phase);
        end
        assign ideal[j]=eligible[j] && !(|ahead);
        assign protected_fill[j]=
          (!purchases[j] || (any_bid[j] && price<=limit_price)) &&
          (!sales[j] || (any_ask[j] && price>=limit_price));
        // Each passive fill improves on the current reference by one.
        // An aggressive order gets one tick of limit improvement exactly
        // when both sides cross aggressively.
        assign improvement[j]=!fill[j] || (level[j]==1 ?
          price==(held[j]?mid+1:mid-1) :
          (held[j]?price-limit_price:limit_price-price)==(top_bid>top_ask));
        assign shares_before[j+1]=shares_before[j]+held[j];
        assign shares_after[j+1]=shares_after[j]+after_hold[j];
        // Signed tick deltas modulo 4096. Even 8 debits or 8 credits are
        // at most 840, so zero cannot conceal an overflow.
        assign net[j+1]=net[j]+(sales[j]?price:0)-(purchases[j]?price:0);
    end
    assign paired=((purchases&(purchases-1'b1))==0) && ((sales&(sales-1'b1))==0)
      && !(|(purchases&sales)) && (|purchases)==crossing && (|sales)==crossing
      && (code!=0)==crossing;
    assign allocation=purchases==(ideal&~held) && sales==(ideal&held);
    assign limits=(&protected_fill) && (crossing ? (price>=95 && price<=105 &&
      {price,1'b0}==({1'b0,top_bid}+{1'b0,top_ask})) : price==0);
    assign conserved=(shares_before[8]==shares_after[8]) && (net[8]==0);
    assign spread=(&improvement) && (!crossing ||
      (top_bid-price==price-top_ask && top_bid-price<=1 && price-top_ask<=1));
endmodule

// A persistent best-priced order can lose arbitration at most seven
// consecutive opportunities with a crossing counterparty. Other orders
// can change on every tick. Update the actual positions after each fill.
module service(input wire clk,freeze,
    input wire [7:0] initial_holding,
    input wire [2:0] choose,
    input wire [15:0] orders,
    output reg [7:0] held,
    output reg [2:0] phase,watch,
    output reg [3:0] misses,
    output wire [7:0] eligible,fill,
    output wire ok,last_chance,starved
);
    wire [7:0] purchases,sales,next_hold;
    market row(.held(held),.orders(orders),.phase(phase),.offset(4'd4),
      .purchases(purchases),.sales(sales),.after_hold(next_hold),.eligible(eligible));
    assign fill=purchases|sales;
    reg init=1;
    always @(posedge clk) begin
        init<=0;
        if(init) begin
            held<=initial_holding;
            phase<=0;
            watch<=choose;
            misses<=0;
        end else begin
            held<=next_hold;
            if(!freeze) phase<=phase+1'b1;
            if(!eligible[watch] || fill[watch]) misses<=0;
            else misses<=misses+1'b1;
        end
    end
    wire [2:0] distance=phase-watch-1'b1;
    assign starved=!init && misses>=8;
    assign last_chance=!init && misses==7 && fill[watch];
    assign ok=init || (misses<={1'b0,distance} && !starved);
endmodule
`default_nettype wire
