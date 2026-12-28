`default_nettype none
module tb_mac;
    reg clk=0, rst_n=0;
    always #1 clk=~clk;

    reg [7:0] tx_data=0;
    reg tx_valid=0, tx_last=0, enable=0;
    wire tx_ready, tx_error, drive, value, busy;
    ev_eth_tx tx(clk,rst_n,tx_data,tx_valid,tx_last,tx_ready,enable,tx_error,drive,value,busy);

    reg tick=0, sample=0, frame_end=0, code_error=0;
    wire [7:0] rx_data;
    wire rx_valid, rx_first, good, bad;
    wire [2:0] reason;
    wire [10:0] length;
    ev_eth_rx rx(clk,rst_n,tick,sample,frame_end,code_error,
                 rx_data,rx_valid,rx_first,good,bad,reason,length);

    integer fd, ntx, nrx, testno;
    integer cycles=0, ended=-1;
    reg extended=0;
    reg [7:0] stimulus [0:4095], expected [0:2047];
    always @(posedge clk) begin
        cycles<=cycles+1;
        if (cycles>2000000) $fatal(1,"MAC timeout in case %0d",testno);
    end

    task load_bytes(input integer n, input integer m);
        integer i;
        begin
            if (n>4096 || m>2048) $fatal(1,"Vector too large");
            for (i=0;i<n;i=i+1)
                if ($fscanf(fd,"%h",stimulus[i])!=1) $fatal(1,"Missing stimulus");
            for (i=0;i<m;i=i+1)
                if ($fscanf(fd,"%h",expected[i])!=1) $fatal(1,"Missing reference");
        end
    endtask

    // Keep the next packet queued through the whole IFG. Withhold byte
    // 'miss' until its acceptance deadline has passed, then offer the tail.
    task run_tx;
        integer n,miss,m,invalid,i,t,errors;
        reg missed;
        begin
            if ($fscanf(fd,"%d %d %d %d",n,miss,m,invalid)!=4) $fatal(1,"Bad TX vector");
            load_bytes(n,m);
            enable=1;
            tx_data=stimulus[0];
            tx_last=n==1;
            tx_valid=1;
            #0;
            while (!tx_ready) begin
                if (drive || !busy || tx_error) $fatal(1,"TX %0d invalid IFG",testno);
                @(negedge clk);
            end
            if (drive || busy) $fatal(1,"TX %0d expected idle",testno);
            @(negedge clk);
            if (ended>=0 && (cycles-ended<576 || (!extended && cycles-ended!=576)))
                $fatal(1,"TX %0d gap %0d",testno,cycles-ended);
            // Once admitted, changing enable cannot truncate a frame.
            enable=0;
            i=1;
            errors=0;
            missed=0;
            for (t=0;t<m*48;t=t+1) begin
                if (drive!==1 || busy!==1 || value!==expected[t/48][(t/6)%8])
                    $fatal(1,"TX %0d mismatch at clock %0d (octet %0d)",testno,t,t/48);
                if (!missed && i<n && i<1514 && tx_ready!==(t==(8+i)*48-1))
                    $fatal(1,"TX %0d wrong byte deadline at clock %0d",testno,t);
                if (tx_error) errors=errors+1;
                tx_valid=i<n && (missed || i!=miss);
                tx_last=i==n-1;
                tx_data=stimulus[i];
                if (tx_ready) begin
                    if (tx_valid) i=i+1;
                    else if (i==miss) missed=1;
                    else $fatal(1,"TX %0d unexpected ready",testno);
                end
                @(negedge clk);
            end
            ended=cycles;
            extended=i<n;
            if (drive!==0 || errors!=invalid || (miss>=0 && !missed))
                $fatal(1,"TX %0d wrong end/error count %0d",testno,errors);
            while (i<n) begin
                if (drive || !tx_ready || !busy || tx_error) $fatal(1,"TX %0d lost drain",testno);
                tx_data=stimulus[i];
                tx_last=i==n-1;
                tx_valid=1;
                i=i+1;
                @(negedge clk);
            end
            tx_valid=0;
            tx_last=0;
        end
    endtask

    task quiet;
        if ({rx_valid,rx_first,good,bad}!==4'b0000)
            $fatal(1,"RX %0d unexpected strobe",testno);
    endtask

    // Interrupt both directions while the RX is delivering tentative bytes.
    task restart;
        integer t;
        begin
            enable=1;
            tx_valid=1;
            tx_data=8'h6c;
            @(negedge clk);
            for (t=0;t<13*48;t=t+1) begin
                tick=t%6==5;
                sample=value;
                @(negedge clk);
            end
            if ({rx_first,rx_valid,rx_data}!=={2'b11,8'h6c}) $fatal(1,"Missing loopback prefix");
            tick=0;
            tx_valid=0;
            rst_n=0;
            @(negedge clk);
            quiet();
            if ({tx_ready,drive,busy,tx_error}!==0) $fatal(1,"TX reset failed");
            rst_n=1;
            frame_end=1;
            @(negedge clk);
            if ({bad,good,reason,length}!=={2'b10,3'd1,11'd0}) $fatal(1,"RX reset failed");
            frame_end=0;
            @(negedge clk);
            quiet();
        end
    endtask

    task run_rx;
        integer n,status,m,code_at,end_error,i,k;
        begin
            if ($fscanf(fd,"%d %d %d %d %d",n,status,m,code_at,end_error)!=5)
                $fatal(1,"Bad RX vector");
            load_bytes((n+7)/8,m>1514 ? 1514 : m);
            k=0;
            for (i=0;i<n;i=i+1) begin
                tick=1;
                sample=stimulus[i/8][i%8];
                code_error=i==code_at;
                @(negedge clk);
                if ({good,bad}!==0 || rx_first!==(rx_valid && k==0))
                    $fatal(1,"RX %0d wrong strobes on bit %0d",testno,i);
                if (rx_valid) begin
                    if (k>=m || k>=1514 || rx_data!==expected[k])
                        $fatal(1,"RX %0d wrong octet %0d",testno,k);
                    k=k+1;
                end
                tick=0;
                code_error=0;
                // Unequal bit intervals. End can follow the last bit immediately.
                if (i+1<n) repeat(4+i%3) begin
                    @(negedge clk);
                    quiet();
                end
            end
            frame_end=1;
            code_error=end_error!=0;
            @(negedge clk);
            if (good!==(status==0) || bad!==(status!=0) || reason!==status[2:0] ||
                length!==m[10:0] || k!=(m>1514 ? 1514 : m) || rx_valid || rx_first)
                $fatal(1,"RX %0d verdict %0d length %0d emitted %0d, expected %0d length %0d",
                       testno,reason,length,k,status,m);
            frame_end=0;
            code_error=0;
            @(negedge clk);
            quiet();
        end
    endtask

    initial begin
        fd=$fopen("vectors.txt","r");
        if (!fd || $fscanf(fd,"%d %d",ntx,nrx)!=2) $fatal(1,"Missing vectors");
        repeat(4) @(negedge clk);
        rst_n=1;
        tx_valid=1;
        repeat(8) begin
            @(negedge clk);
            if ({tx_ready,drive,busy,tx_error}!==0) $fatal(1,"TX admitted while disabled");
        end
        restart();
        for (testno=0; testno<ntx; testno=testno+1) run_tx();
        for (testno=0; testno<nrx; testno=testno+1) run_rx();
        $fclose(fd);
        $display("MAC PASS %0d TX, %0d RX",ntx,nrx);
        $finish;
    end
endmodule
`default_nettype wire
