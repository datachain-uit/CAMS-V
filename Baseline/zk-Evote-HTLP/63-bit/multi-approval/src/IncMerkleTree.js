const utils = require('./utils');

class MerkleTree {
  constructor(depth) {
    this.depth = depth;
    this.zeros = MerkleTree.getZeroValueLevels(depth);
    this.tree = Array(depth)
      .fill(0)
      .map(() => []);
    this.tree[depth] = [
      MerkleTree.hashLeftRight(this.zeros[depth - 1], this.zeros[depth - 1]),
    ];
  }

  rebuildSparseTree() {
    for (let level = 0; level < this.depth; level += 1) {
      this.tree[level + 1] = [];

      for (let pos = 0; pos < this.tree[level].length; pos += 2) {
        this.tree[level + 1].push(
          MerkleTree.hashLeftRight(
            this.tree[level][pos],
            this.tree[level][pos + 1] ?? this.zeros[level],
          ),
        );
      }
    }
  }

  insertLeaves(leaves) {
    // eslint-disable-next-line no-param-reassign
    leaves = leaves.map(BigInt);

    this.tree[0] = this.tree[0].concat(leaves);
    this.rebuildSparseTree();
  }

  getLeaves() {
    return this.tree[0];
  }

  generateProof(element) {
    // eslint-disable-next-line no-param-reassign
    element = BigInt(element);

    const elements = [];

    let index = this.tree[0].indexOf(element);

    if (index === -1) {
      throw new Error(
        `Couldn't find ${element} in the MerkleTree number: ${this.treeNumber}`,
      );
    }

    for (let level = 0; level < this.depth; level += 1) {
      if (index % 2 === 0) {
        elements.push(this.tree[level][index + 1] ?? this.zeros[level]);
      } else {
        elements.push(this.tree[level][index - 1]);
      }

      index = Math.floor(index / 2);
    }

    return {
      element,
      elements,
      insertedIndex: this.tree[0].indexOf(element),
      root: this.root,
    };
  }

  get root() {
    return this.tree[this.depth][0];
  }

  static hashLeftRight(left, right) {
    return utils.poseidon([left, right]);
  }

  static getZeroValue() {
    return 0n;
  }

  static getZeroValueLevels(depth) {

    const levels = [];

    levels.push(MerkleTree.getZeroValue());

    for (let level = 1; level < depth; level += 1) {

      levels.push(
        MerkleTree.hashLeftRight(levels[level - 1], levels[level - 1]),
      );
    }
    return levels;
  }
}

module.exports = MerkleTree;
