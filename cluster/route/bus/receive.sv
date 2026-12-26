`default_nettype none
// Two synchronized receiver inputs on a common line. The observed bit
// can be different at every clock. There is no compliant-frame assumption.
module receive_formal(input wire clk,chain,sample,input wire [7:0] noise,
    output wire ok);
    localparam RESET=0,ARM=1,EXEC=2,STOP=3;
    reg [1:0] state=RESET;
    reg [8:0] tick=0;
    reg [7:0] expected_data;
    reg [1:0] expected_flags;
    reg failed=0;
    wire retire=state==EXEC && tick==333;

    // Sample data at bit centers. A low stop permanently freezes A
    // until the next external launch, while B keeps recording each slot.
    always @(posedge clk) begin
        if(state==RESET) begin state<=ARM; tick<=0; end
        else if(state==ARM || (retire && chain)) begin
            state<=EXEC;
            tick<=0;
            expected_flags<=0;
            if(!failed) expected_data<=0;
        end else if(state==EXEC) begin
            case(tick)
                50: expected_flags[0]<=sample;
                80,110,140,170,200,230,260,290:
                    if(!failed) expected_data<={expected_data[6:0],sample};
                320: begin
                    expected_flags<={expected_flags[0],sample};
                    if(!sample) failed<=1;
                end
            endcase
            if(retire) state<=STOP;
            else tick<=tick+1'b1;
        end
    end

    wire [3:0] oe_a,oe_b;
    wire [5:0] pc_a,pc_b;
    wire [15:0] time_a,time_b;
    wire [7:0] data,flags;
    wire run_a,done_a,fault_a,retire_a,run_b,done_b,fault_b,retire_b;
    ev_core #(.B(0)) a(.clk(clk),.rst_n(state!=RESET),.start(state==ARM),
        .wr(1'b0),.wr_addr(6'd0),.wr_data(32'd0),.chain(chain),
        .tx(noise),.pins({noise[3:2],sample,noise[0]}),.pc(pc_a),
        .elapsed_out(time_a),.oe(oe_a),.rx(data),.running(run_a),
        .done(done_a),.fault(fault_a),.retire(retire_a));
    ev_core #(.B(1)) b(.clk(clk),.rst_n(state!=RESET),.start(state==ARM),
        .wr(1'b0),.wr_addr(6'd0),.wr_data(32'd0),.chain(chain),
        .tx(noise),.pins({noise[7:6],sample,noise[4]}),.pc(pc_b),
        .elapsed_out(time_b),.oe(oe_b),.rx(flags),.running(run_b),
        .done(done_b),.fault(fault_b),.retire(retire_b));

    reg [5:0] a_word;
    reg [8:0] a_age;
    integer j;
    always @* begin
        a_word=tick<80 ? 0 : tick==320 ? 9 : tick<333 ? 10 : 11;
        a_age=tick<80 ? tick : tick>320 && tick<333 ? tick-321 : 0;
        for(j=0;j<8;j=j+1) if(tick>=80+j*30 && tick<110+j*30) begin
            a_word=j+1; a_age=tick-(80+j*30);
        end
    end
    wire [5:0] b_word=tick<50 ? 0 : tick<320 ? 1 : tick<333 ? 2 : 3;
    wire [8:0] b_age=tick<50 ? tick : tick<320 ? tick-50 : tick<333 ? tick-320 : 0;
    wire mapping=state!=EXEC || (tick<=333 && data==expected_data &&
        (tick>50 || expected_flags==0) && (tick>320 || !expected_flags[1]) &&
        flags=={6'd0,expected_flags} && pc_b==b_word && time_b==b_age &&
        (failed || (pc_a==a_word && time_a==a_age)));
    wire status=run_b==(state==EXEC) && done_b==(state==STOP) && !fault_b &&
        run_a==(state==EXEC && !failed) && done_a==(state==STOP || failed) &&
        fault_a==failed && retire_a==(retire && !failed) && retire_b==retire;
    assign ok=state==RESET || (status && mapping && !oe_a && !oe_b &&
                                (state!=ARM || !failed));
endmodule
`default_nettype wire
