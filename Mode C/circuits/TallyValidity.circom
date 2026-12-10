pragma circom 2.1.5;

include "./DecryptionPrimitives.circom";
include "circomlib/circuits/poseidon.circom";

template BatchTallyValidity(nTrustees, nCandidates, nSelections) {
    assert(nSelections > 0 && nSelections <= nCandidates);
    signal input context;
    signal input maxVotes;
    signal input C2x[nCandidates];
    signal input C2y[nCandidates];
    signal input Dx[nCandidates][nTrustees];
    signal input Dy[nCandidates][nTrustees];
    signal input lambda[nTrustees];
    signal input counts[nCandidates];
    signal output binding;

    component limitBits = Num2Bits(32);
    limitBits.in <== maxVotes;
    component domain = Poseidon(2);
    domain.inputs[0] <== context;
    domain.inputs[1] <== counts[0];
    binding <== domain.out;
    component weights[nTrustees];
    for (var i = 0; i < nTrustees; i++) {
        weights[i] = CanonicalScalar();
        weights[i].value <== lambda[i];
    }

    component c2Check[nCandidates];
    component dCheck[nCandidates][nTrustees];
    component scaled[nCandidates][nTrustees];
    component add[nCandidates][nTrustees];
    component result[nCandidates];
    component countBits[nCandidates];
    component countRange[nCandidates];
    component subtract[nCandidates];
    signal ax[nCandidates][nTrustees + 1];
    signal ay[nCandidates][nTrustees + 1];
    signal countSum[nCandidates + 1];
    countSum[0] <== 0;
    for (var j = 0; j < nCandidates; j++) {
        c2Check[j] = SubgroupPoint();
        c2Check[j].x <== C2x[j];
        c2Check[j].y <== C2y[j];
        ax[j][0] <== 0;
        ay[j][0] <== 1;
        for (var i = 0; i < nTrustees; i++) {
            // D is stored only after verifying the corresponding partial proof.
            dCheck[j][i] = BabyCheck();
            dCheck[j][i].x <== Dx[j][i];
            dCheck[j][i].y <== Dy[j][i];
            scaled[j][i] = EdwardsMul(251);
            scaled[j][i].x <== Dx[j][i];
            scaled[j][i].y <== Dy[j][i];
            for (var b = 0; b < 251; b++) scaled[j][i].bits[b] <== weights[i].bits[b];
            add[j][i] = BabyAdd();
            add[j][i].x1 <== ax[j][i];
            add[j][i].y1 <== ay[j][i];
            add[j][i].x2 <== scaled[j][i].out[0];
            add[j][i].y2 <== scaled[j][i].out[1];
            ax[j][i + 1] <== add[j][i].xout;
            ay[j][i + 1] <== add[j][i].yout;
        }
        subtract[j] = BabyAdd();
        subtract[j].x1 <== C2x[j];
        subtract[j].y1 <== C2y[j];
        subtract[j].x2 <== -ax[j][nTrustees];
        subtract[j].y2 <== ay[j][nTrustees];
        countBits[j] = Num2Bits(32);
        countBits[j].in <== counts[j];
        countSum[j + 1] <== countSum[j] + counts[j];
        countRange[j] = LessEqThan(32);
        countRange[j].in[0] <== counts[j];
        countRange[j].in[1] <== maxVotes;
        countRange[j].out === 1;
        result[j] = EdwardsMul(32);
        result[j].x <== 5299619240641551281634865583518297030282874472190772894086521144482721001553;
        result[j].y <== 16950150798460657717958625567821834550301663161624707787222815936182638968203;
        for (var b = 0; b < 32; b++) result[j].bits[b] <== countBits[j].out[b];
        subtract[j].xout === result[j].out[0];
        subtract[j].yout === result[j].out[1];
    }
    countSum[nCandidates] === maxVotes * nSelections;
}

component main {public [context, maxVotes, C2x, C2y, Dx, Dy, lambda, counts]} = BatchTallyValidity(4, 2, 1);
