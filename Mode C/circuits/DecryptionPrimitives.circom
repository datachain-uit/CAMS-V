pragma circom 2.1.5;

include "circomlib/circuits/babyjub.circom";
include "circomlib/circuits/comparators.circom";

template EdwardsMul(n) {
    signal input x;
    signal input y;
    signal input bits[n];
    signal output out[2];
    signal ax[n + 1];
    signal ay[n + 1];
    signal px[n + 1];
    signal py[n + 1];
    ax[0] <== 0;
    ay[0] <== 1;
    px[0] <== x;
    py[0] <== y;
    component add[n];
    component dbl[n];
    for (var i = 0; i < n; i++) {
        bits[i] * (1 - bits[i]) === 0;
        add[i] = BabyAdd();
        add[i].x1 <== ax[i];
        add[i].y1 <== ay[i];
        add[i].x2 <== px[i];
        add[i].y2 <== py[i];
        ax[i + 1] <== ax[i] + bits[i] * (add[i].xout - ax[i]);
        ay[i + 1] <== ay[i] + bits[i] * (add[i].yout - ay[i]);
        dbl[i] = BabyDbl();
        dbl[i].x <== px[i];
        dbl[i].y <== py[i];
        px[i + 1] <== dbl[i].xout;
        py[i + 1] <== dbl[i].yout;
    }
    out[0] <== ax[n];
    out[1] <== ay[n];
}

template CanonicalScalar() {
    signal input value;
    signal output bits[251];
    component binary = Num2Bits(251);
    binary.in <== value;
    component range = LessThan(251);
    range.in[0] <== value;
    range.in[1] <== 2736030358979909402780800718157159386076813972158567259200215660948447373041;
    range.out === 1;
    for (var i = 0; i < 251; i++) bits[i] <== binary.out[i];
}

template SubgroupPoint() {
    signal input x;
    signal input y;
    component curve = BabyCheck();
    curve.x <== x;
    curve.y <== y;
    component order = EdwardsMul(251);
    order.x <== x;
    order.y <== y;
    var q = 2736030358979909402780800718157159386076813972158567259200215660948447373041;
    for (var i = 0; i < 251; i++) order.bits[i] <== (q >> i) & 1;
    order.out[0] === 0;
    order.out[1] === 1;
}
