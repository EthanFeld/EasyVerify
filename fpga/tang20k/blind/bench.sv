`default_nettype none
// EVB byte transport. Only the host supplies firmware and stimulus. Observe
// the public pins of one unmodified chip. No test IDs select logic here.
module blind_bench(
    input wire clk, rst_n, input wire [7:0] byte_in, input wire valid,
    output reg [7:0] byte_out, output reg send, input wire tx_busy
);
    localparam [4:0] MAGIC=0, V=1, B=2, TAG=3, SIZE=4, TX=5, COUNT=6,
      IDLE=7, CODE=8, LO=9, HI=10, VALUE=11, CHECK=12, ISSUE=13,
      ECHO=14, DROP=15, RECORD=16, READ=17, HEADER=18, TRACE=19, ENDING=20;
    reg [4:0] state;
    reg [7:0] firmware [0:255];
    reg [19:0] changes [0:31];
    reg [23:0] events [0:127];
    reg [7:0] tag, tx, residue, change_count, error, result;
    reg [9:0] byte_count, offset;
    reg [7:0] change_index;
    reg [15:0] pending, prior, ticks;
    reg [3:0] level;
    reg malformed;
    reg [20:0] gap;
    reg [7:0] event_count, previous, event_index;
    reg [3:0] field;
    reg [1:0] op;
    reg [7:0] data;
    reg req;
    wire [7:0] status, value, oe;
    wire [7:0] observed={oe[3:0],value[3:0]&oe[3:0]};
    wire [19:0] change=changes[change_index[4:0]];
    // On the edge seeing RUN echo the wrapper executes its first tick.
    // Apply stimulus before an edge and record that tick one edge later.
    wire launching=state==ECHO && status[2] && op==2;
    wire [15:0] next_tick=launching ? 16'd0 : ticks+1'b1;
    wire advance=(launching || state==RECORD) && change_index<change_count &&
                  change[19:4]==next_tick;
    wire [3:0] external_pins=advance ? change[3:0] : level;
    wire [3:0] pins=observed[3:0] | (external_pins & ~oe[3:0]);
    wire read_status=state!=READ;
    tt_um_easyverify chip(
      .clk(clk),.rst_n(rst_n),.ena(1'b1),.ui_in(data),.uo_out(status),
      .uio_in({req,op,read_status,pins}),.uio_out(value),.uio_oe(oe)
    );
    wire [23:0] event_data=events[event_index[6:0]];
    wire can_send=!send && !tx_busy;
    reg [7:0] outgoing;
    always @* begin
      case(field)
        0: outgoing=8'h45;
        1: outgoing=8'h56;
        2: outgoing=8'h42;
        3: outgoing=tag;
        4: outgoing=error;
        5: outgoing=result;
        6: outgoing=ticks[7:0];
        7: outgoing=ticks[15:8];
        default: outgoing=event_count;
      endcase
      if(state==TRACE)
        case(field)
          0: outgoing=event_data[7:0];
          1: outgoing=event_data[15:8];
          default: outgoing=event_data[23:16];
        endcase
      if(state==ENDING) outgoing=residue;
    end
    // Backpressure is sampled before every byte, including the final XOR.
    // The intervening quiet cycle lets a registered UART latch the request.
    always @(posedge clk) begin
      send<=0;
      if(!rst_n) begin
        state<=MAGIC; gap<=0; req<=0; op<=0; data<=0; byte_out<=0;
        level<=0; change_index<=0; change_count<=0; ticks<=0; residue<=0;
        error<=0; result<=0; event_count<=0; event_index<=0; field<=0;
        offset<=0; byte_count<=0; malformed<=0; previous<=0;
        tag<=0; tx<=0; pending<=0; prior<=0;
      end else if(state<=CHECK) begin
        // Incomplete UART frames time out after about 35 ms at 60 MHz.
        if(valid) begin
          gap<=0;
          residue<=residue ^ byte_in;
          case(state)
            MAGIC: if(byte_in==8'h45) begin state<=V; residue<=8'h45; end
            V: if(byte_in==8'h56) state<=B;
               else if(byte_in==8'h45) residue<=8'h45;
               else state<=MAGIC;
            B: if(byte_in==8'h42) state<=TAG;
               else if(byte_in==8'h45) begin state<=V; residue<=8'h45; end
               else state<=MAGIC;
            TAG: begin
              tag<=byte_in; error<=0; result<=0; event_count<=0; event_index<=0;
              ticks<=0; previous<=0; field<=0; state<=SIZE;
            end
            SIZE: begin
              byte_count<={byte_in,2'b00};
              malformed<=byte_in==0 || byte_in>64;
              state<=TX;
            end
            TX: begin tx<=byte_in; state<=COUNT; end
            COUNT: begin
              change_count<=byte_in;
              if(byte_in>32) malformed<=1;
              state<=IDLE;
            end
            IDLE: begin
              level<=byte_in[3:0];
              if(|byte_in[7:4]) malformed<=1;
              offset<=0; change_index<=0;
              state<=byte_count!=0 ? CODE : (change_count!=0 ? LO : CHECK);
            end
            CODE: begin
              if(offset<256) firmware[offset[7:0]]<=byte_in;
              offset<=offset+1'b1;
              if(offset+1'b1==byte_count) state<=change_count!=0 ? LO : CHECK;
            end
            LO: begin pending[7:0]<=byte_in; state<=HI; end
            HI: begin pending[15:8]<=byte_in; state<=VALUE; end
            VALUE: begin
              if(change_index<32) changes[change_index[4:0]]<={pending,byte_in[3:0]};
              if((change_index!=0 && pending<=prior) || |byte_in[7:4]) malformed<=1;
              prior<=pending;
              change_index<=change_index+1'b1;
              state<=change_index+1'b1==change_count ? CHECK : LO;
            end
            CHECK: begin
              residue<=0; offset<=0; change_index<=0; op<=0; data<=0;
              if(malformed || residue!=byte_in) begin error<=2; state<=HEADER; end
              else state<=ISSUE;
            end
            default: state<=MAGIC;
          endcase
        end else if(&gap) state<=MAGIC;
        else gap<=gap+1'b1;
      end else begin
        if(advance) begin level<=change[3:0]; change_index<=change_index+1'b1; end
        case(state)
          ISSUE: begin req<=1; state<=ECHO; end
          ECHO: if(status[2]) begin
            req<=0;
            if(status[3]) begin error<=2; state<=HEADER; end
            else if(op==2) state<=RECORD;
            else state<=DROP;
          end
          DROP: if(!status[2]) begin
            if(offset==byte_count) begin
              if(!status[4]) begin error<=2; state<=HEADER; end
              else begin data<=tx; op<=2; state<=ISSUE; end
            end else begin
              op<=1; data<=firmware[offset[7:0]]; offset<=offset+1'b1; state<=ISSUE;
            end
          end
          RECORD: begin
            if(ticks==0 || previous!=observed) begin
              if(event_count<128) begin
                events[event_count[6:0]]<={observed,ticks};
                event_count<=event_count+1'b1;
              end else error[2]<=1;
            end
            previous<=observed;
            ticks<=ticks+1'b1;
            if(status[6]) begin error[0]<=status[5]; state<=READ; end
            else if(ticks==16'hfffe) begin error[3]<=1; state<=READ; end
          end
          READ: begin result<=status; state<=HEADER; end
          HEADER, TRACE, ENDING: if(can_send) begin
            send<=1; byte_out<=outgoing; residue<=residue^outgoing;
            if(state==ENDING) state<=MAGIC;
            else if(state==HEADER && field==8) begin
              field<=0; state<=event_count==0 ? ENDING : TRACE;
            end else if(state==TRACE && field==2) begin
              event_index<=event_index+1'b1; field<=0;
              if(event_index+1'b1==event_count) state<=ENDING;
            end else field<=field+1'b1;
          end
          default: state<=MAGIC;
        endcase
      end
    end
endmodule
`default_nettype wire
