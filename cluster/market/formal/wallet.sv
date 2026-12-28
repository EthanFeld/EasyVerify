`default_nettype none
// Every trace allowed by the market contracts is a trace here. The
// account may sit out or fill at *any* price from 95 to 105. Paired
// settlement guarantees that a flat account buys and a holder sells.
module wallet(
    input wire clk,seed,fill,
    input wire [3:0] quote,
    output reg [6:0] rows,
    output reg held,
    output reg [10:0] cash,
    output wire safe,low,high
);
    reg init=1,original;
    wire [6:0] price=quote<=10 ? 95+quote : 100;
    always @(posedge clk) begin
        init<=0;
        if(init) begin
            held<=seed;
            original<=seed;
            rows<=0;
            cash<=1000;
        end else if(rows<64) begin
            rows<=rows+1'b1;
            if(fill) begin
                held<=!held;
                cash<=held ? cash+price : cash-price;
            end
        end
    end
    // Wealth marked at the fixed 100-point numeraire changes by at
    // most five per fill. If parity disagrees, at least one row was
    // idle. This extra five makes the 64-row cash floor tight.
    wire [11:0] base=original ? 1100 : 1000;
    wire [11:0] wealth={1'b0,cash}+(held?100:0);
    wire parity=held^original^rows[0];
    wire [11:0] radius=5*(rows-parity);
    wire invariant=rows<=64 && (!parity || rows!=0) &&
        wealth+radius>=base && wealth<=base+radius;
    assign safe=init || (invariant && cash>=585 && cash<=1415);
    assign low=!init && rows==64 && cash==585;
    assign high=!init && rows==64 && cash==1415;
endmodule
`default_nettype wire
