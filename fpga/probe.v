`default_nettype none
// Logic-analyzer outputs only. No USB connector or analog PHY.
module ulx3s(input wire clk25, output wire [7:0] led, output wire [7:0] probe);
    wire clk60, locked;
    pll60 clockgen(.clk25(clk25), .clk60(clk60), .locked(locked));
    reg [7:0] startup=0;
    always @(posedge clk60) startup <= {startup[6:0],locked};
    experiment lab(.clk(clk60),.rst_n(&startup),.led(led),.probe(probe));
endmodule

module experiment(input wire clk, input wire rst_n,
                  output wire [7:0] led, output wire [7:0] probe);
    // Two unchanged wrappers. The ROM sequencer has the same interface as
    // an external programmer. Index 492 starts a new exchange without reload.
    reg [10:0] rom [0:493];
    initial $readmemh("setup.hex",rom);
    reg [8:0] index;
    reg [10:0] word_data;
    always @(posedge clk) word_data <= rom[index];
    wire select_device=word_data[10];
    wire [1:0] command=word_data[9:8];
    wire [7:0] payload=word_data[7:0];
    localparam FETCH=0, SETUP=1, STROBE=2, RELEASE=3, OBSERVE=4, CHECK=5, FAIL=6;
    reg [2:0] state;
    reg [1:0] trial;
    reg [2:0] passed;
    reg [11:0] hcount,dcount;
    reg [13:0] watchdog;
    reg [24:0] uptime;
    wire [7:0] ho,hv,he,do_,dv,de;
    wire req=state==STROBE;
    wire active_echo=select_device ? do_[2] : ho[2];
    wire [1:0] bus=he[0] ? hv[1:0] : de[0] ? dv[1:0] : 2'b10;
    // Corrupt one complete symbol on one receiver only. The monitor still
    // sees exactly what the transmitter emitted, including any invalid ACK.
    wire bad_request=trial==1 && he[0] && hcount>=400 && hcount<440;
    wire bad_reply=trial==2 && de[0] && dcount>=800 && dcount<840;
    wire [7:0] host_pins = {req && !select_device,command,1'b1,2'b0,bus^{2{bad_reply}}};
    wire [7:0] device_pins = {req && select_device,command,1'b1,2'b0,bus^{2{bad_request}}};
    tt_um_easyverify host(
        .clk(clk),.rst_n(rst_n),.ena(1'b1),.ui_in(payload),.uo_out(ho),
        .uio_in(host_pins),
        .uio_out(hv),.uio_oe(he));
    tt_um_easyverify device(
        .clk(clk),.rst_n(rst_n),.ena(1'b1),.ui_in(payload),.uo_out(do_),
        .uio_in(device_pins),
        .uio_out(dv),.uio_oe(de));
    wire correct = trial==0 ? ho==8'h50 && do_==8'h50 && hcount==2160 && dcount==1800 :
                   trial==1 ? ho==8'h70 && do_==8'h70 && hcount==1400 && dcount==0 :
                              ho==8'h70 && do_==8'h50 && hcount==1400 && dcount==1800;
    assign probe={state==FAIL, state==CHECK, bad_reply,bad_request,de[0],he[0],bus};
    assign led={uptime[24],state==FAIL,&passed,trial,passed};
    always @(posedge clk) begin
        if (!rst_n) begin
            state<=FETCH; index<=0; trial<=0; passed<=0;
            watchdog<=0; uptime<=0; hcount<=0; dcount<=0;
        end else begin
            uptime<=uptime+1;
            watchdog<=watchdog+1;
            if (he[0]) hcount<=hcount+1;
            if (de[0]) dcount<=dcount+1;
            case (state)
                FETCH: state<=SETUP;
                SETUP: state<=STROBE;
                STROBE: if (active_echo) state<=RELEASE;
                RELEASE: if (!active_echo) begin
                    if (index==493) state<=OBSERVE;
                    else begin index<=index+1; state<=FETCH; end
                end
                OBSERVE: if (ho[6] && do_[6]) state<=CHECK;
                CHECK: if (correct && he==0 && de==0) begin
                    passed[trial]<=1;
                    trial<=trial==2 ? 0 : trial+1;
                    index<=492; state<=FETCH; watchdog<=0;
                    hcount<=0; dcount<=0;
                end else state<=FAIL;
                default: state<=FAIL;
            endcase
            if ((&watchdog) || ho[3] || do_[3] || (he[0] && de[0]) ||
                (he!=0 && he!=3) || (de!=0 && de!=3)) state<=FAIL;
        end
    end
endmodule
`default_nettype wire
