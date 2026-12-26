// FPGA companion for the EasyVerify low-speed bench, outside the frozen ASIC.
// 1209:0001 is a shared pid.codes test ID for in-house experiments only.
// Do not deploy, redistribute or sell devices using this ID.
module usb_control(
    input  wire        clk, reset,
    input  wire        rx_valid,
    input  wire [3:0]  rx_len,
    input  wire [87:0] rx_packet,
    output reg         tx_start,
    output reg  [3:0]  tx_len,
    output reg  [87:0] tx_packet,
    output reg  [6:0]  address,
    output reg         configured
);
    // Packet byte zero in bits 7:0. Includes PID and CRC, excludes SYNC.
    localparam [7:0] SETUP=8'h2d, OUT=8'he1, IN=8'h69, ACK=8'hd2,
                     DATA0=8'hc3, DATA1=8'h4b, STALL=8'h1e;
    localparam [2:0] REJECT=0, READ=1, DONE=2, SET_ADDR=3,
                     SET_CFG=4, SET_ALT=5;
    localparam [2:0] DEVICE=0, CONFIG=1, LANG=2, PRODUCT=3, SHORT=4;
    localparam [1:0] NONE=0, SETUP_DATA=1, OUT_DATA=2, HOST_ACK=3;
    localparam [1:0] IDLE=0, CHECK_RX=1, SEND_DATA=2;

    reg [2:0] phase, descriptor;
    reg [1:0] expect_next, state, page;
    reg [4:0] remaining;
    reg       toggle, reading, is_setup, is_status;
    reg [6:0] pending;
    reg [31:0] reply;

    // The short token check is combinational. Data CRC advances one byte
    // per cycle in either direction, including received CRC for a residue test.
    function automatic [4:0] crc5(input [10:0] field);
        integer i;
        reg [4:0] c;
        begin
            c = 5'h1f;
            for (i=0; i<11; i=i+1)
                c = (c >> 1) ^ ((field[i] ^ c[0]) ? 5'h14 : 5'h0);
            crc5 = ~c;
        end
    endfunction

    function automatic [15:0] update(input [15:0] start, input [7:0] b);
        integer i;
        reg [15:0] c;
        begin
            c = start;
            for (i=0; i<8; i=i+1)
                c = (c >> 1) ^ ((b[i] ^ c[0]) ? 16'ha001 : 16'h0);
            update = c;
        end
    endfunction

    wire [7:0] pid = rx_packet[7:0];
    wire token_ok = rx_len==3 && rx_packet[14:8]==address &&
                    rx_packet[18:15]==0 && rx_packet[23:19]==crc5(rx_packet[18:8]);
    reg [79:0] stream;
    reg [15:0] crc;
    reg [3:0] left;
    reg [63:0] setup_bytes;
    wire [7:0]  kind   = setup_bytes[7:0];
    wire [7:0]  req    = setup_bytes[15:8];
    wire [15:0] value  = setup_bytes[31:16];
    wire [15:0] idx    = setup_bytes[47:32];
    wire [15:0] length = setup_bytes[63:48];

    // USB 1.1, 8-byte EP0. One self-powered configuration, one vendor
    // interface, no other endpoints. Product string 1 is "EasyVerify".
    reg [63:0] chunk;
    always @* begin
        case (descriptor)
            DEVICE: case (page)
                0: chunk=64'h0800000001100112;
                1: chunk=64'h0100010000011209;
                default: chunk=64'h0000000000000100;
            endcase
            CONFIG: case (page)
                0: chunk=64'hc000010100120209;
                1: chunk=64'h00ff000000040900;
                default: chunk=0;
            endcase
            LANG: chunk=64'h0000000004090304;
            PRODUCT: case (page)
                0: chunk=64'h0073006100450316;
                1: chunk=64'h0072006500560079;
                default: chunk=64'h0000007900660069;
            endcase
            default: chunk={32'b0,reply};
        endcase
    end
    wire [3:0] send_count = (phase!=READ) ? 0 :
                            (remaining>8) ? 4'd8 : remaining[3:0];

    // Decode while checking the DATA0, and commit only after good CRC16.
    reg [2:0] next_phase, next_desc;
    reg [4:0] size;
    reg [31:0] short_data;
    always @* begin
        next_phase = REJECT;
        next_desc = SHORT;
        size = 0;
        short_data = 0;
        case ({kind,req})
            16'h8006: if (length!=0) begin  // GET_DESCRIPTOR
                case (value)
                    16'h0100: if (idx==0) begin next_desc=DEVICE;  size=18; end
                    16'h0200: if (idx==0) begin next_desc=CONFIG;  size=18; end
                    16'h0300: if (idx==0) begin next_desc=LANG;    size=4;  end
                    16'h0301: if (idx==16'h0409 || idx==0) begin
                        next_desc=PRODUCT; size=22;
                    end
                    default: size=0;
                endcase
                if (size!=0) next_phase=READ;
            end
            16'h0005: if (!configured && value<128 && idx==0 && length==0)
                next_phase=SET_ADDR;
            16'h0009: if (address!=0 && value<=1 && idx==0 && length==0)
                next_phase=SET_CFG;
            16'h010b: if (configured && value==0 && idx==0 && length==0)
                next_phase=SET_ALT;
            16'h8008: if (address!=0 && value==0 && idx==0 && length==1) begin
                next_phase=READ; size=1; short_data={31'b0,configured};
            end
            16'h810a: if (configured && value==0 && idx==0 && length==1) begin
                next_phase=READ; size=1;
            end
            16'h8000,16'h8100,16'h8200: if (value==0 && length==2 &&
                ((kind==8'h80 && idx==0) || (kind==8'h81 && idx==0 && configured) ||
                 (kind==8'h82 && (idx==0 || idx==16'h80)))) begin
                next_phase=READ; size=2; short_data={31'b0,kind==8'h80};
            end
            // Read-only challenge: wValue followed by its one's complement.
            16'hc042: if (configured && idx==0 && length==4) begin
                next_phase=READ; size=4; short_data={~value,value};
            end
            default: next_phase=REJECT;
        endcase
    end

    always @(posedge clk) begin
        tx_start <= 0;
        if (reset) begin
            address <= 0; configured <= 0;
            state <= IDLE; phase <= REJECT; expect_next <= NONE;
            reading <= 0; tx_packet <= 0; tx_len <= 0;
        end else if (rx_valid) begin
            // An intervening packet always breaks token/data and IN/ACK pairs.
            state <= IDLE;
            expect_next <= NONE;
            if (token_ok && pid==SETUP)
                expect_next <= SETUP_DATA;
            else if (token_ok && pid==OUT)
                expect_next <= OUT_DATA;
            else if (token_ok && pid==IN) begin
                if (phase==REJECT || phase==DONE) begin
                    tx_packet <= {80'b0,STALL}; tx_len <= 1; tx_start <= 1;
                end else begin
                    tx_packet <= {16'b0,chunk,(toggle ? DATA1 : DATA0)};
                    tx_len <= send_count + 4'd3;
                    stream <= {16'b0,chunk}; left <= send_count;
                    crc <= 16'hffff; state <= SEND_DATA;
                end
            end else if ((expect_next==SETUP_DATA && pid==DATA0 && rx_len==11) ||
                         (expect_next==OUT_DATA && (pid==DATA0 || pid==DATA1) &&
                          rx_len>=3 && rx_len<=11)) begin
                is_setup <= expect_next==SETUP_DATA;
                is_status <= pid==DATA1 && rx_len==3;
                setup_bytes <= rx_packet[71:8];
                stream <= rx_packet[87:8]; left <= rx_len - 1'b1;
                crc <= 16'hffff; state <= CHECK_RX;
            end else if (expect_next==HOST_ACK && rx_len==1 && pid==ACK) begin
                // Any retry before this ACK gets identical bytes and DATA PID.
                if (phase==READ && remaining>8) begin
                    page <= page + 1'b1;
                    remaining <= remaining - 5'd8;
                    toggle <= ~toggle;
                end else if (phase==READ) begin
                    phase <= DONE;
                end else begin
                    if (phase==SET_ADDR) address <= pending;
                    if (phase==SET_CFG) configured <= pending[0];
                    phase <= REJECT;
                end
            end
        end else if (state!=IDLE) begin
            if (left!=0) begin
                crc <= update(crc,stream[7:0]);
                stream <= stream >> 8;
                left <= left - 1'b1;
            end else if (state==CHECK_RX) begin
                state <= IDLE;
                if (crc==16'hb001) begin
                    tx_start <= 1; tx_len <= 1;
                    if (is_setup) begin
                        // Unsupported requests get an ACK here and then STALL.
                        tx_packet <= {80'b0,ACK};
                        phase <= next_phase; descriptor <= next_desc;
                        reply <= short_data; pending <= value[6:0];
                        remaining <= length<{11'b0,size} ? length[4:0] : size;
                        toggle <= 1; page <= 0; reading <= 0;
                    end else if (is_status && reading && (phase==READ || phase==DONE)) begin
                        // A host may end a descriptor probe after the first 8
                        // bytes, or repeat its OUT if our ACK went missing.
                        tx_packet <= {80'b0,ACK}; phase <= DONE;
                    end else begin
                        tx_packet <= {80'b0,STALL};
                    end
                end
            end else begin
                state <= IDLE; tx_start <= 1; expect_next <= HOST_ACK;
                if (phase==READ) reading <= 1;
                case (tx_len)
                    3: tx_packet[23:8]  <= ~crc;
                    4: tx_packet[31:16] <= ~crc;
                    5: tx_packet[39:24] <= ~crc;
                    6: tx_packet[47:32] <= ~crc;
                    7: tx_packet[55:40] <= ~crc;
                    8: tx_packet[63:48] <= ~crc;
                    9: tx_packet[71:56] <= ~crc;
                   10: tx_packet[79:64] <= ~crc;
                   11: tx_packet[87:72] <= ~crc;
                    default: tx_start <= 0;
                endcase
            end
        end
    end
endmodule
