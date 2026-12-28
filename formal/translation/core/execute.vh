    // Decode predicates from the reference fetch, not the DUT decoder.
    wire launch = !running && start && rst_n;
    wire fresh = launch || !rst_n;
    wire execute = running && rst_n;
    wire step = execute && opcode==0;
    wire waiting = execute && opcode==1;
    wire branch = execute && opcode==2;
    wire restart = retiring && rst_n && chain;
    wire new_byte = fresh || restart;
    wire [3:0] mask = 4'd1 << word[29:28];
    wire hit = (|(pins & mask)) == word[27];
    wire timeout = waiting && !hit && elapsed==word[15:0];
    wire stop = timeout || (retiring && rst_n && !chain);
    wire issue = step && elapsed==0;
    wire complete = step && elapsed[8:0]==word[8:0];

    // A loop is a redirect from fall-through by the encoded full span.
    // A zero count on entry starts the extra trips. Exhaustion falls through.
    wire [3:0] extras = word[12:9];
    wire [3:0] span = {1'b0,word[15:13]}+4'd1;
    wire repeat_end = complete && extras!=0;
    wire [3:0] owed = remaining==0 ? extras : remaining-1'b1;
    wire [5:0] advance = pc+6'd1-(repeat_end && owed!=0 ? span : 4'd0);
    wire [5:0] address = new_byte ? 0 :
        branch && hit ? word[5:0] :
        complete || branch || (waiting && hit) ? advance : pc;
    wire [3:0] trips = new_byte ? 0 : repeat_end ? owed : remaining;
    wire [15:0] age = new_byte || complete || (waiting && hit) ? 0 :
        step || (waiting && !timeout) ? elapsed+16'd1 : elapsed;

    // All issue-time effects use the old transmit register.
    wire [1:0] mode = word[21:20];
    wire p0 = mode==0 ? word[26] : mode==1 ? shift[0] : mode==2 && shift[7];
    wire en0 = mode==3 ? !shift[7] : word[22];
    wire [7:0] drive = {word[29:27],p0,word[25:23],en0};
    wire [7:0] pads = fresh || timeout ? 0 : issue ? drive : {value,oe};
    wire [7:0] left = (shift<<1) | (shift>>7);
    wire [7:0] right = (shift>>1) | (shift<<7);
    wire [7:0] outgoing = !rst_n ? 0 : new_byte ? tx :
        issue && word[19] ? (mode<2 ? right : left) : shift;
    wire [2:0] sample = word[18:16];
    wire [7:0] sources = {3'b0,pins,1'b0};
    wire capture = issue && sample>0 && sample<5;
    wire [7:0] incoming = new_byte ? 0 :
        capture ? (rx<<1) | sources[sample] : rx;

    wire busy = launch || (execute && !stop);
    wire finished = !fresh && (done || stop);
    wire failed = !fresh && (fault || timeout);
