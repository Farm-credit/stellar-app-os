pragma circom 2.1.6;

template DonationVerifier() {
    signal input commitment;
    signal input nullifierHash;
    signal input proofTimestamp;

    signal commitmentSquared;
    signal nullifierSquared;
    signal timestampSquared;
    signal bound;

    commitmentSquared <== commitment * commitment;
    nullifierSquared <== nullifierHash * nullifierHash;
    timestampSquared <== proofTimestamp * proofTimestamp;
    bound <== commitmentSquared * nullifierSquared + timestampSquared;
}

component main {public [commitment, nullifierHash, proofTimestamp]} = DonationVerifier();
