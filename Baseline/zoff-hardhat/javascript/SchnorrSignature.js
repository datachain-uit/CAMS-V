const utils = require("ffjavascript").utils;
const { order,F } = require("circomlib/src/babyjub.js");
const BabyJubJub = require("./BabyJubPoint");
const mimcjs = require("circomlib/src/mimc7.js");

    function sign(secretValue, array){
      const xValue = BigInt(secretValue);
      const kValue = BabyJubJub.randFr();
      const rValue = BabyJubJub.G.mul(kValue);
      const M = mimcjs.multiHash(array);
      const eValue = mimcjs.multiHash([rValue.x, rValue.y, M]);
      const a = (xValue * eValue) % order;
      if((kValue.n - a) > 0){
        let sValue = (kValue.n - a) % order;
        return {'E': eValue , 'S': sValue }
      }
      if((kValue.n - a) < 0){
        let sValue = (kValue.n - a) + order;
        return {'E': eValue , 'S': sValue }
      }

    }
    function verify(e,s,publicKey,M){
      const public_key = BigInt(publicKey);
      const bufferedPubKey = utils.leInt2Buff(public_key,32);
      const babyJub = new BabyJubJub.BabyJubPoint();
      const unCompressed = babyJub.decompress(bufferedPubKey);

      const babyJubJub = new BabyJubJub.BabyJubPoint(unCompressed[0],unCompressed[1]);
      const sG = BabyJubJub.G.mul(s);
      const eY = babyJubJub.mul(e);
      const rv = sG.add(eY);
      const m = mimcjs.multiHash(M);
      const ev = mimcjs.multiHash([rv.x,rv.y,m]);

      if(ev == e){
        return true;
      }
      else{
        return false;
      }

    }

exports.sign = sign;
exports.verify = verify;
