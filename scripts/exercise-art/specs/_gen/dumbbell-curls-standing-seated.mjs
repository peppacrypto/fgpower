import fs from 'fs';
const W='/home/dev-peppa/fgpower/scripts/exercise-art/specs/';
const out={};
const stand={root:{pos:[0,0.92,0],pitch:2},spine:{flex:0},neck:{flex:-4},legL:{pos:[0.17,0,0.02],anchor:'sole',pitch:0,yaw:6},legR:{pos:[-0.17,0,0.02],anchor:'sole',pitch:0,yaw:-6}};
const sit={root:{pos:[0,0.54,0.4],pitch:0},spine:{flex:0},neck:{flex:-4},legL:{pos:[0.15,0,0.85],anchor:'sole',pitch:0,yaw:6},legR:{pos:[-0.15,0,0.85],anchor:'sole',pitch:0,yaw:-6}};
const dbs=[{type:'dumbbell',hand:'L',kg:8},{type:'dumbbell',hand:'R',kg:8}];
const arm=(flex,abd,elbow,pron,rot=0)=>({fk:{flex,abd,rot,elbow},rel:'chest',hand:'grip',grip:0.016,pron});
// pose: [flex,abd,elbow,pron,rot]
const P=(a,b)=>({armL:arm(...a),armR:arm(...b)});
// rig.js: an fk arm's pron 0 is the NEUTRAL grip (palms toward the body, the dumbbell standing up at the top), -90 supinates
// (palms forward at the bottom, up at the top) and +90 pronates; the rig mirrors it per side, so BOTH arms take the SAME value.
// Until 2026-11-26 this file assumed -90 neutral / 0 supinated and negated the right arm by hand (mir), so the hammer curl lay
// its dumbbells flat with one palm forward and one back, the plain curl was done with a hammer grip, and the reverse curl had
// one hand under the dumbbell. The owner's testers saw it in Rosca Martelo and Rosca Biceps com Halteres.
const NEU=0,SUP=-90,PRO=90;
const rest=(p,r=0)=>[0,15,8,p,r], top=(p,r=0)=>[8,10,140,p,r];
const save=(slug,cam,props,frames,more={})=>{out[slug]={slug,camera:cam,muscles:['biceps'],props,frames,...more};};
const F=(base,l,r)=>({...base,...P(l,r)});
const mir=(a)=>a;
const both=(base,a)=>F(base,a,mir(a));
const cam={az:50,el:8};
const S=stand;
save('hammer-curls',cam,dbs,{start:both(S,rest(NEU)),mid:both(S,[4,10,75,NEU]),end:both(S,top(NEU))});
save('dumbbell-bicep-curl',cam,dbs,{start:both(S,rest(SUP)),mid:both(S,[4,10,75,SUP]),end:both(S,top(SUP))});
// Alternates: the tops sit at the two ends of the loop (start: left up, mid: both down, end: right up). The loop plays
// start -> end -> start, so the arms strictly alternate, one rep each. With both down at the start (the old frames) the
// left arm did two reps in a row across the seam.
save('alternate-hammer-curl',cam,dbs,{start:F(S,top(NEU),rest(NEU)),mid:both(S,rest(NEU)),end:F(S,rest(NEU),top(NEU))},{tempo:{up:1,down:1.8,maxLoop:6.5}});
// dumbbell alternate: palms in at start, supinate while curling
save('dumbbell-alternate-bicep-curl',cam,dbs,{start:F(S,top(SUP),rest(NEU)),mid:both(S,rest(NEU)),end:F(S,rest(NEU),top(SUP))},{tempo:{up:1,down:1.8,maxLoop:6.5}});
save('seated-dumbbell-curl',cam,[...dbs,{type:'flat-bench'}],{start:both(sit,rest(NEU)),mid:both(sit,[2,24,80,-45]),end:both(sit,top(SUP))});
// inner: the elbows stay at the sides and the shoulders turn out (rot), so the forearms open outward in line with the outer
// deltoid while the wrists turn from neutral to palms up, as the catalog says. The old pose lifted the elbows 40 degrees
// out to the side instead and kept a near-neutral grip.
const innerTop=[0,12,135,SUP,-40];
save('standing-inner-biceps-curl',{az:20,el:8},dbs,{start:both(S,rest(NEU)),mid:both(S,[0,13,80,-45,-22]),end:both(S,innerTop)});
save('seated-dumbbell-inner-biceps-curl',{az:20,el:8},[...dbs,{type:'flat-bench'}],{start:both(sit,rest(NEU)),mid:both(sit,[0,13,80,-45,-22]),end:both(sit,innerTop)});
save('standing-dumbbell-reverse-curl',cam,dbs,{start:both(S,rest(PRO)),mid:both(S,[4,10,75,PRO]),end:both(S,top(PRO))});
// zottman: neutral at the bottom, palms up on the way up and at the top, the wrists turn over AT the top, palms down on the
// way down. A rep that comes back by another path cannot be a there-and-back loop: the frames go once around the rep and END
// where they START, and tempo.onePass drops the return pass (motion.js timelineOf), so the loop is the rep itself: lift,
// squeeze with the palms up, the turn, the slow lowering. The old frames put the pronated half-way pose after the top, so
// the figure lowered half-way and went up again; a first fix turned the wrists while the arm was still moving, so the
// palms-up top never showed (review 2026-11-26).
const Z=(flex,abd,elbow,pron)=>both(S,[flex,abd,elbow,pron]);
save('zottman-curl',cam,dbs,{start:Z(0,15,8,NEU),mid:Z(3,12,50,SUP),mid2:Z(8,10,135,SUP),mid3:Z(8,10,135,PRO),mid4:Z(3,12,50,PRO),end:Z(0,15,8,NEU)},
 {tempo:{onePass:true,up:1.1,down:1.9,even:1.6,maxLoop:6.5},stillEnd:'mid2',qaAllow:{'twitch:forearm':'a Zottman curl turns the forearm over at the top (palms up to palms down) and back at the bottom: that turn is the exercise','twitch:hand':'the hand follows that same turn of the forearm at the top'}});
// Cross-body hammer curl: the arms alternate, as the catalog says, with the tops at the two ends of the loop like the other
// alternates (start: left up across the chest, mid2: both down, end: right up). The shoulder turns in (rot +) so the forearm
// crosses the chest toward the opposite shoulder; with rot 0 the dumbbell stopped at its own shoulder. The old frames moved
// only the right arm, forever, with both biceps lit (review 2026-11-26).
// flex 45 / abd -5 / elbow 105 with rot 70 puts the dumbbell's top end at the opposite collarbone, clear of the chin; with
// the elbow bent further it ends under the chin at the mid-line, and with less flex it enters the chest (swept with check.mjs).
const cross=[45,-5,105,NEU,70], crossMid=[20,-3,70,NEU,38];
const cb=(l,r)=>({...S,armL:arm(...l),armR:arm(...r)});
save('cross-body-hammer-curl',{az:8,el:8},dbs,{start:cb(cross,rest(NEU)),mid:cb(crossMid,rest(NEU)),mid2:cb(rest(NEU),rest(NEU)),mid3:cb(rest(NEU),crossMid),end:cb(rest(NEU),cross)},{tempo:{up:1,down:1.8,maxLoop:6.5}});
for(const [k,v] of Object.entries(out))fs.writeFileSync(W+k+'.json',JSON.stringify(v,null,1));
console.log(Object.keys(out).join(' '));
