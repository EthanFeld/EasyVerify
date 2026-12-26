`default_nettype none

// Local interface between the cycle-level checks and the slot-level tree.
// Permission is independent of both child summaries in the local proofs.
module grant_cell(
    input wire left, right, prefer_right, permit,
    output wire request, choose_left, choose_right
);
    assign request = left || right;
    assign choose_left = permit && left && (!prefer_right || !right);
    assign choose_right = permit && right && (prefer_right || !left);
endmodule

`default_nettype wire
