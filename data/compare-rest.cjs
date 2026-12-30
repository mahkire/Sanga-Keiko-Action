// node data/compare-rest.cjs [各相手・各方針の試合数]
const fs = require("node:fs");

const html = fs.readFileSync(__dirname + "/../index.html", "utf8");
const scripts = [...html.matchAll(/<script>([^]*?)<\/script>/g)].map(m => m[1]).join("\n");
const engine = fs.readFileSync(__dirname + "/ai-engine.js", "utf8") + "\n" + scripts.slice(0, scripts.indexOf("const playerSelect")) +
    scripts.slice(scripts.indexOf("function resetFighters"), scripts.indexOf("function prepareBattle"));
const rounds = Number(process.argv[2] || 200);
const games = Number(process.argv.find(x => x.startsWith("--games="))?.slice(8) || 512);
const resume = process.argv.includes("--resume");
const duel = process.argv.find(x => x.startsWith("--duel="));
let baseline = null;
if(process.argv.includes("--calibrate")){
    throw Error("相手別方針の再決定には「ゼロから学習」を使用してください。");
}
if(resume || duel){
    try {
        const source = fs.readFileSync(__dirname + "/ai-data.js","utf8");
        const json = source.match(/^\s*globalThis\.keikoAI\s*=\s*([\s\S]+?)\s*;?\s*$/);
        baseline = JSON.parse(json[1]);
        if(!baseline?.matchups || !baseline.policies) throw Error();
    } catch {
        console.error("ゲーム用の ai-data.js を読み込めません。ファイルを確認してください。");
        process.exit(1);
    }
}
const preview = process.argv.includes("--preview");
// 対戦専用。ゲームの観戦と同じ判断・乱数を使い、学習処理は読み込まない。
if(duel){
    const pair = duel.slice(7).split(",").map(Number);
    if(!/^\d+,\d+$/.test(duel.slice(7)) || pair[0] === pair[1] ||
        !Number.isInteger(rounds) || rounds < 1 || rounds > 100000 || resume || process.argv.includes("--write-ai")){
        console.error("異なる力士2人と1～100000の整数を指定してください。");
        process.exit(1);
    }
    const match = new Function("globalThis","pair","rounds","progress",engine + `
        let gameActive, autoEnabled = true, winner;
        function finishBattle(result){winner=result.winner;gameActive=false;}
        function addLog(){}
        [player,enemy] = pair.map(i => characters[i]);
        if(!player || !enemy) throw Error("力士が見つかりません。");
        loadMatchup();
        if(!memory.trained) throw Error("選択した2人の学習済みデータがありません。");
        let elapsed = 0, wins = 0, losses = 0;
        for(let r=1;r<=rounds;r++){
            resetFighters();
            gameActive = true;
            winner = null;
            battleTime = 0;
            startReadyAttacks();
            advanceBattle(600000);
            elapsed += battleTime;
            wins += Number(winner === player.name);
            losses += Number(winner === enemy.name);
            if(r%100===0 || r===rounds) progress(r,player.name,enemy.name);
        }
        const average = (elapsed/rounds/1000).toFixed(2);
        const draws = rounds-wins-losses;
        function row(ch,w,l){
            return [ch.name,rounds,...[w,l,draws].map(n=>(100*n/rounds).toFixed(2)),average].join(",");
        }
        return [row(player,wins,losses),row(enemy,losses,wins)];
    `);
    try {
        const result = match({keikoAI:baseline},pair,rounds,progress);
        if(preview){
            for(const row of result) console.log("ROW|summary|" + row);
            console.log("DONE|duel");
        }else{
            console.log("力士,試合数,勝利%,敗北%,引き分け%,平均対戦時間(秒)");
            console.log(result.join("\n"));
        }
    }catch(error){
        console.error(error.message);
        process.exitCode=1;
    }
    return;
}
if(!Number.isInteger(games) || games < 1 || games > 100000) throw Error("学習回数が範囲外です");
if(!Number.isInteger(rounds) || rounds < 2 || rounds % 2) throw Error("試合数は正の偶数を指定してください");

const offline = String.raw`
const policies = ["休息なし", "標準", "こまめ", "低疲労優先"];
let training = false;
function formatAI(data){
    return "globalThis.keikoAI = {\n" +
        '  "policies": ' + JSON.stringify(data.policies, null, 2) + ',\n' +
        '  "matchups": ' + JSON.stringify(data.matchups) + '\n};\n';
}

function progressValue(){
    return positionValue(position) + left.edge - right.edge + hpValue(playerHP,player) - hpValue(enemyHP,enemy);
}

function recordOutcome(side, finished){
    if(!side.trial && !side.restTrials?.length) return;
    const progress = progressValue();
    const bonus = finished ? (losingSide === "enemy" ? finishValue : -finishValue) : 0;
    const direction = side === left ? 1 : -1;
    if(side.trial){
        rememberReward(side.trial.key, direction * (progress - side.trial.start + bonus));
        side.trial = null;
    }
    // 次の選択で休む効果も含むように、各判断から2手を追跡。休息終了は数えない。
    if(side.restTrials && (finished || side.tech)){
        for(const trial of side.restTrials){
            trial.moves++;
            if(!finished && trial.moves < 2) continue;
            const recovery = finished ? 0 : fatigueCostValue(side, trial.fatigue);
            rememberReward(trial.key, direction * (progress - trial.start + bonus) + recovery);
        }
        if(finished) side.restTrials.length = 0;
        else if(side.restTrials[0]?.moves >= 2) side.restTrials.shift();
    }
}

function rememberReward(key, reward){
    const stats = memory.results[key] ??= {count:0, mean:0};
    // 全試行の平均を保持する。
    stats.count++;
    stats.mean += (reward - stats.mean) / stats.count;
}

function rememberChoice(side, opponent, tech){
    side.trial = {
        key:contextKey(side, opponent) + "/" + tech,
        start:progressValue()
    };
}

function trainMatchup(){
    training = true;
    autoEnabled = true;
    for(let i = 0; i < games; i++){
        resetFighters();
        if(i % 500 === 0) progress(completed+i,player.name,enemy.name);
        gameActive = true;
        battleTime = 0;
        startReadyAttacks();
        advanceBattle(600000);
    }
    gameActive = false;
    autoEnabled = false;
    training = false;
    memory.trained = true;
}

`;
const benchmark = `
    let gameActive, autoEnabled, target, policy, winner, seed;
    Math.random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    let teacher;
    const gamePolicy = restPolicy;
    // 方針比較中だけ上書きする。追加学習と成績測定では常にゲームと同じ方針を使う。
    restPolicy = side => target ? (side === target ? policies[policy] : "標準") : gamePolicy(side);
    if(baseline) Object.assign(aiData.policies, baseline.policies);
    const planRest = timedRest;
    timedRest = (side, opponent, limit, policy) => {
        if(!training) return planRest(side, opponent, limit, policy);
        // ゼロから学習する時だけ、追加の探索で休息と即攻の両方を試す。
        const plan = planRest(side, opponent, limit, policy, teacher ?? memory, !teacher && Math.random() < .5);
        if(plan.key){
            (side.restTrials ??= []).push({
                key:plan.key + "/" + plan.action, moves:0,
                start:progressValue(), fatigue:side.fatigue
            });
        }
        return plan;
    };
    const play = chooseCpuTech;
    chooseCpuTech = (side, opponent, hp, opponentHP) => {
        if(!training) return play(side, opponent, hp, opponentHP);
        // 追加学習はゲームと同じ抽選を1回だけ行う。初期学習は従来の探索率を維持する。
        const tech = teacher
            ? play(side, opponent, hp, opponentHP, teacher)
            : Math.random() < .5 ? techList[Math.floor(Math.random() * techList.length)]
                                 : play(side, opponent, hp, opponentHP, memory, .12);
        rememberChoice(side, opponent, tech);
        return tech;
    };
    const start = startReadyAttacks;
    startReadyAttacks = () => {
        if(training){
            for(const side of [left,right]){
                if(side.end <= battleTime) recordOutcome(side, false);
            }
        }
        start();
    };
    function finishBattle(result){
        if(training){
            recordOutcome(left, true);
            recordOutcome(right, true);
        }
        winner = result.winner;
        gameActive = false;
    }
    function addLog(){}
    let completed = 0;
    const rows = characters.map(() => [0,0,0]);
    const elapsedMs = characters.map(() => 0);
    const overall = characters.map(() => policies.map(() => 0));
    function bestPolicy(scores, fallback){
        const best = Math.max(...scores);
        return scores[policies.indexOf(fallback)] === best ? fallback : policies[scores.indexOf(best)];
    }
    function fight(i,j,r,focus){
        player = characters[r%2 ? j : i];
        enemy = characters[r%2 ? i : j];
        seed = (focus == null ? 900000000 : 1000000) + ((i*characters.length+j)*rounds + r)*31;
        resetFighters();
        target = focus == null ? null : (player === characters[focus] ? left : right);
        battleTime = 0;
        gameActive = autoEnabled = true;
        winner = null;
        startReadyAttacks();
        advanceBattle(600000);
        completed++;
        if(completed % 500 === 0) progress(completed,player.name,enemy.name);
    }
    for(let i=0; i<characters.length; i++) for(let j=i+1; j<characters.length; j++){
        target = null;
        player = characters[i];
        enemy = characters[j];
        seed = 12345 + i*100 + j;
        const key = [player.name, enemy.name].sort().join("/");
        teacher = baseline?.matchups[key];
        if(baseline){
            if(!teacher?.trained || !teacher.results || !Object.keys(teacher.results).length ||
                ![player, enemy].every(ch => policies.includes(baseline.policies[ch.name]))){
                throw Error("追加学習に必要なデータがありません　" + key);
            }
            // 前回と同じ試合を繰り返さず、同一の入力からは再現可能にする。
            for(const stat of Object.values(teacher.results)){
                if(!Number.isSafeInteger(stat.count) || stat.count < 1 || !Number.isFinite(stat.mean))
                    throw Error("学習データが不正です　" + key);
                seed = 1 + (seed + stat.count) % 2147483646;
            }
        }
        // 選択は開始時のモデルに固定し、新しい結果は従来の集計のコピーに加える。
        memory = aiData.matchups[key] = teacher ? structuredClone(teacher) : {results:{}};
        trainMatchup();
        completed += games;
        progress(completed,player.name,enemy.name);
        // ゼロから学習したときだけ、双方の対戦相手別方針を決め直す。
        if(!resume){
            memory.policies = {};
            for(const k of [i,j]){
                const wins = policies.map(() => 0);
                for(let r=0; r<rounds; r++) for(policy=0; policy<policies.length; policy++){
                    fight(i,j,r,k);
                    if(winner === characters[k].name){
                        wins[policy]++;
                        overall[k][policy]++;
                    }
                }
                const name = characters[k].name;
                memory.policies[name] = bestPolicy(wins,aiData.policies[name] ?? "標準");
            }
        }
        // 双方の実戦方針で独立した試合を行い、1試合から双方の成績を集計する。
        for(let r=0; r<rounds; r++){
            fight(i,j,r,null);
            for(const k of [i,j]){
                rows[k][!winner ? 2 : winner === characters[k].name ? 0 : 1]++;
                elapsedMs[k] += battleTime;
            }
        }
    }
    report("力士,試合数,勝利%,敗北%,引き分け%,平均対戦時間(秒)");
    rows.forEach((row,i) => {
        const name = characters[i].name;
        if(!baseline) aiData.policies[name] = bestPolicy(overall[i],"標準");
        const total = row.reduce((sum,n) => sum+n,0);
        const averageSeconds = (elapsedMs[i] / total / 1000).toFixed(2);
        report([name,total,...row.map(n => (100*n/total).toFixed(2)),averageSeconds].join(","));
    });
    return formatAI(aiData);
`;
const lines = [];
function progress(count, a, b){
    if(preview) console.log("PROGRESS|" + count + "|" + a + " 対 " + b);
}
const simulate = new Function("resume", "baseline", "rounds", "games", "Math", "progress", "report",
    engine + "\n" + offline + benchmark);
let output;
try {
    output = simulate(resume, baseline, rounds, games, Object.create(Math), progress, line=>lines.push(line));
} catch(error){
    console.error(error.message);
    process.exit(1);
}

if(preview){
    const path = require("node:path");
    const run = path.join(__dirname,"training-runs",(resume ? "resume-" : "new-")+Date.now()+"-"+process.pid);
    fs.mkdirSync(run,{recursive:true});
    fs.writeFileSync(path.join(run,"ai-data.js"),output);
    fs.writeFileSync(path.join(run,"rest-results.csv"),"\uFEFF"+lines.join("\r\n")+"\r\n");
    for(const line of lines.slice(1)){
        console.log("ROW|summary|" + line);
    }
    console.log("DONE|" + run);
}else{
    console.log(lines.join("\n"));
    if(process.argv.includes("--write-ai")) fs.writeFileSync(__dirname + "/ai-data.js", output);
}
