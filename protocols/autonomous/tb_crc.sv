`timescale 1ps/1ps
`default_nettype none
module tb_crc #(parameter A=49, B=9);
    reg clk=0, rst_n=0, request=0, status=1;
    reg [1:0] cmd=0;
    reg [7:0] payload=0;
    wire [7:0] result, value, oe;
    integer broken=0;
    wire p0=oe[0] ? value[0] : 1'b0; // external pull-down during launch
    wire p2=oe[2] ? value[2] : 1'b0;
    wire p1=broken==0 ? p2 : broken==2;
    tt_um_easyverify dut (
        .clk(clk), .rst_n(rst_n), .ena(1'b1),
        .ui_in(payload), .uo_out(result), .uio_in({request,cmd,status,1'b0,p2,p1,p0}),
        .uio_out(value), .uio_oe(oe)
    );
    always #8333 clk=!clk;
    task send(input [1:0] op, input [7:0] byte_in);
        begin
            status=1; cmd=op; payload=byte_in;
            @(negedge clk); request=1;
            repeat (3) @(negedge clk);
            if (result[3:2]!==2'b01) $fatal(1,"invalid command response %h",result);
            request=0;
            if (op!=2) begin
                repeat (3) @(negedge clk);
                if (result[3:2]!==0) $fatal(1,"stuck echo");
            end
        end
    endtask
    task read_slot(input lane, input [7:0] address);
        begin
            status=0; cmd={1'b0,lane}; payload=address;
            repeat (3) @(negedge clk);
        end
    endtask

    reg [31:0] words [0:A+B-1];
    reg [7:0] data [0:63], mask [0:63];
    integer input_file, output_file, frames, i,j,f,k,t,n,slot;
    reg carry, parity, want_a, want_b;
    initial begin
        $readmemh("images.hex",words);
        input_file=$fopen("rows.txt","r");
        output_file=$fopen("rx.txt","w");
        if (!input_file || !output_file || $fscanf(input_file,"%d",frames)!=1 || frames<1)
            $fatal(1,"invalid vectors");
        repeat (5) @(negedge clk);
        rst_n=1;
        send(0,0);
        for (i=0;i<A+B;i=i+1) begin
            if (i==A) send(0,8'ha5);
            for (j=0;j<4;j=j+1) send(1,words[i][8*j+:8]);
        end
        if (result!==8'h10) $fatal(1,"image pair not ready");

        // Stuck link in either direction must fault A without committing
        // its row. B completes independently. Reuse both images afterwards.
        for (broken=1;broken<=2;broken=broken+1) begin
            send(0,8'hb0); send(1,8'h03); send(1,8'h83); send(2,0);
            repeat (108) @(negedge clk);
            if (result!==8'h70 || oe!==4) $fatal(1,"stuck link status");
            read_slot(0,8'h80);
            if (result!==8'h80) $fatal(1,"partial result committed");
            read_slot(1,8'h80);
            if (result!==1) $fatal(1,"independent lane failed");
        end
        broken=0;
        for (f=0;f<frames;f=f+1) begin
            if ($fscanf(input_file,"%d",n)!=1 || n<1 || n>64) $fatal(1,"invalid row count");
            send(0,8'hb0);
            for (i=0;i<n;i=i+1) begin
                if ($fscanf(input_file,"%h %h",data[i],mask[i])!=2) $fatal(1,"missing row");
                send(1,data[i]); send(1,mask[i]);
            end
            if (result!==8'h10) $fatal(1,"rows not ready");
            send(2,0);
            if (result!==8'h94 || oe!==0) $fatal(1,"bad launch");
            carry=0;
            for (i=0;i<n;i=i+1) begin
                parity=carry^(^(data[i][6:0]&mask[i][6:0]));
                for (t=0;t<108;t=t+1) begin
                    @(negedge clk);
                    k=t/14; slot=t%14;
                    if (t>=98) want_b=mask[i][7];
                    else if (slot<3) want_b=mask[i][k];
                    else if (slot<6) want_b=(k==6);
                    else want_b=(slot<9);
                    // Observe the rotated data, the feedback result and
                    // the inter-row carry through the pads alone.
                    if (t==0) want_a=carry;
                    else if (t>=92) want_a=parity && (t<103 || !mask[i][7]);
                    else want_a=(slot>=1 && slot<=4 || slot==5 && mask[i][k]) && data[i][k];
                    if (oe!==(i==0 && t==0 ? 4 : 5) || p2!==want_b || p0!==want_a)
                        $fatal(1,"frame %d row %d tick %d OE %h A/B %b%b expected %b%b",
                               f,i,t,oe,p0,p2,want_a,want_b);
                    if (result[7:3]!==((i==n-1 && t==107) ? 5'b01010 : 5'b10010))
                        $fatal(1,"wrong latency or fault in frame %d row %d tick %d",f,i,t);
                end
                carry=parity && !mask[i][7];
            end
            read_slot(0,8'h80);
            if (result!==n) $fatal(1,"A count mismatch");
            read_slot(1,8'h80);
            if (result!==n) $fatal(1,"B count mismatch");
            for (i=0;i<n;i=i+1) begin
                read_slot(0,i);
                if (result!==0 && result!==1) $fatal(1,"invalid RX bit");
                $fwrite(output_file,"%b",result[0]);
            end
            $fwrite(output_file,"\n");
        end
        $fclose(input_file); $fclose(output_file);
        $display("PASS paired CRC, %0d launches, two link faults and recovery",frames);
        $finish;
    end
endmodule
`default_nettype wire
