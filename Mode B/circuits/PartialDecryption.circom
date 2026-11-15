pragma circom 2.1.5;

include "./DecryptionPrimitives.circom";
include "circomlib/circuits/poseidon.circom";

template PartialDecryptionProof(nCandidates) {
    signal input context;
    signal input PKx;
    signal input PKy;
    signal input C1x[nCandidates];
    signal input C1y[nCandidates];
    signal input Dx[nCandidates];
    signal input Dy[nCandidates];
    signal input s_i;
    signal output binding;

    component scalar = CanonicalScalar();
    scalar.value <== s_i;
    component pbk = BabyPbk();
    pbk.in <== s_i;
    PKx === pbk.Ax;
    PKy === pbk.Ay;
    component domain = Poseidon(2);
    domain.inputs[0] <== context;
    domain.inputs[1] <== s_i;
    binding <== domain.out;

    component points[nCandidates];
    component decrypt[nCandidates];
    for (var j = 0; j < nCandidates; j++) {
        points[j] = SubgroupPoint();
        points[j].x <== C1x[j];
        points[j].y <== C1y[j];
        decrypt[j] = EdwardsMul(251);
        decrypt[j].x <== C1x[j];
        decrypt[j].y <== C1y[j];
        for (var i = 0; i < 251; i++) decrypt[j].bits[i] <== scalar.bits[i];
        Dx[j] === decrypt[j].out[0];
        Dy[j] === decrypt[j].out[1];
    }
}

component main {public [context, PKx, PKy, C1x, C1y, Dx, Dy]} = PartialDecryptionProof(2);
