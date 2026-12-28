`timescale 1ps/1ps
`default_nettype none

module tb_link #(
    parameter integer LOOP=0,
    parameter integer BYTES=1,
    parameter integer EVENTS=1
);
    localparam NLP=1024, LOSS=6400;
    reg clk=0, rst_n=0, sending=0, feed=0;
    always #8333 clk=!clk;
    reg [8:0] outgoing[0:BYTES-1];
    reg [31:0] stimulus[0:EVENTS-1];
    reg [1:0] peer=0, previous=0;
    integer sent=0, results=0, credits=0, tick=0, i, txlog, rxlog;
    wire [1:0] tx_pair;
    wire [1:0] rx_pair=feed ? tx_pair : peer;
    wire tx_valid=sending && sent<BYTES;
    wire tx_last=tx_valid && outgoing[sent][8];
    wire [7:0] tx_data=tx_valid ? outgoing[sent][7:0] : 0;
    wire tx_ready, tx_error, ready, fault, link_up;
    wire [7:0] rx_data;
    wire [10:0] rx_length;
    wire [2:0] rx_reason;
    wire rx_valid, rx_last, rx_first, rx_good, rx_bad;
    // Force a full queue in the independent-peer test, then impose ordinary
    // stream backpressure, including across byte and frame boundaries.
    wire rx_ready=(LOOP || results>=3) && tick%7>2 && tick%13!=0;

    ev_eth_link #(.NLP_TICKS(NLP), .LOSS_TICKS(LOSS)) dut(.*);

    reg stalled=0;
    reg [20:0] held;
    integer bits=0, last_tick=0, early=0, nominal=0, late=0;
    always @(posedge clk) begin
        tick=tick+1;
        if (tick>1000000) $fatal(1,"link timeout");
        if (rst_n && fault!==0) $fatal(1,"loader or firmware fault at %d",tick);
        if (ready) begin
            if (tx_error!==0 || (^tx_pair)===1'bx || tx_pair==3)
                $fatal(1,"invalid transmitter output");
            if (tx_valid && tx_ready) sent<=sent+1;
            if (previous!=tx_pair) $fdisplay(txlog,"%0d %0d",tick,tx_pair);
            previous<=tx_pair;
            if (stalled && (!rx_valid || held!=={rx_data,rx_first,rx_last,rx_length}))
                $fatal(1,"read changed under backpressure");
            stalled<=rx_valid && !rx_ready;
            held<={rx_data,rx_first,rx_last,rx_length};
            if (rx_valid && credits==0) $fatal(1,"exposed uncommitted data");
            if (rx_valid && rx_ready) begin
                $fdisplay(rxlog,"B %0d %0d %0d %0d",rx_first,rx_last,rx_length,rx_data);
                if (rx_last) credits=credits-1;
            end
            // Observe the recovered strobe for coverage only. The stimulus
            // generator never reads it or any other state inside the DUT.
            if (dut.strobe) begin
                if (bits!=0) case (tick-last_tick)
                    5: early=early+1;
                    6: nominal=nominal+1;
                    7: late=late+1;
                    default: $fatal(1,"strobe interval out of range");
                endcase
                last_tick=tick;
                bits=bits+1;
            end
            if (rx_good || rx_bad) begin
                if (rx_good===rx_bad || (rx_reason==0)!=rx_good)
                    $fatal(1,"inconsistent verdict");
                $fdisplay(rxlog,"V %0d %0d %0d %0d %0d",rx_reason,bits,early,nominal,late);
                if (rx_good) credits=credits+1;
                results<=results+1;
                bits=0;
                early=0;
                nominal=0;
                late=0;
            end
        end
    end

    initial begin
        txlog=$fopen("tx.log","w");
        rxlog=$fopen("rx.log","w");
        $readmemh("tx.hex",outgoing);
        if (!LOOP) $readmemh("peer.hex",stimulus);
        repeat (4) @(negedge clk);
        rst_n=1;
        wait(ready);
        @(negedge clk);
        if (tick>=2000 || link_up!==0) $fatal(1,"bad boot");
        $display("Booted via public pins at tick %0d",tick);
        if (LOOP) begin
            feed=1;
            repeat (3*NLP+40) @(negedge clk);
            if (link_up!==1 || results!=0) $fatal(1,"pulse acquisition failed");
            // Assert valid during a fourth link pulse. It must finish first.
            wait(tx_pair==1);
            @(negedge clk);
            sending=1;
        end else begin
            sending=1;
            // Non-clock-aligned changes. Each entry gives a line state and
            // dwell time in picoseconds, independent of the DUT clock.
            for (i=0; i<EVENTS; i=i+1) begin
                peer=stimulus[i][1:0];
                #(stimulus[i]>>2);
            end
            peer=0;
        end
        wait(sent==BYTES);
        wait(!dut.tx_busy);
        repeat (64) @(negedge clk);
        if (!link_up) $fatal(1,"missing link after valid packets");
        feed=0;
        repeat (LOSS+32) @(negedge clk);
        if (link_up!==0 || credits!=0 || rx_valid || bits!=0 || !ready)
            $fatal(1,"did not drain or timeout");
        $fclose(txlog);
        $fclose(rxlog);
        $display("TX bytes %0d, RX verdicts %0d, clocks %0d",sent,results,tick);
        $finish;
    end
endmodule
`default_nettype wire
