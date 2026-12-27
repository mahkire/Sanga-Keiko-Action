using System;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using System.Diagnostics;
using System.Text;
using System.Collections.Concurrent;

class Trainer : Form {
    static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    static readonly string DataDir = Path.Combine(Root,"data");
    static readonly string Model = Path.Combine(DataDir,"ai-data.js");
    static readonly string Backup = Model + ".bak";
    readonly RadioButton fresh = new RadioButton(), resume = new RadioButton();
    readonly RadioButton duel = new RadioButton();
    readonly ComboBox first = new ComboBox(), second = new ComboBox();
    readonly NumericUpDown matches = new NumericUpDown();
    readonly Label gameLabel = new Label(), roundLabel = new Label(), modeHint = new Label(), foot = new Label();
    readonly Label firstLabel = new Label(), secondLabel = new Label(), matchLabel = new Label();
    readonly System.Collections.Generic.List<DataGridViewRow> trainingRows = new System.Collections.Generic.List<DataGridViewRow>();
    string trainingStatus;
    bool matchDone;
    readonly NumericUpDown games = new NumericUpDown(), rounds = new NumericUpDown();
    readonly Label count = new Label(), status = new Label();
    readonly ProgressBar bar = new ProgressBar();
    readonly DataGridView table = new DataGridView();
    readonly Button run = new Button(), stop = new Button(), apply = new Button(), restore = new Button();
    readonly Timer timer = new Timer();
    readonly ConcurrentQueue<string> messages = new ConcurrentQueue<string>();
    Process child;
    string folder, error;
    bool cancelled;
    int total;
    readonly Color ink = Color.FromArgb(28,46,67), accent = Color.FromArgb(12,104,96);
    T Put<T>(T c, int x,int y,int w,int h,string text) where T:Control {
        c.SetBounds(x,y,w,h);
        c.Text=text;
        Controls.Add(c);
        return c;
    }
    void ActionButton(Button b,string name,int x,int y,int width,EventHandler handler,bool primary){
        Put(b,x,y,width,38,name);
        b.FlatStyle=FlatStyle.Flat;
        b.FlatAppearance.BorderSize=0;
        b.BackColor=primary?accent:Color.FromArgb(222,231,239);
        b.ForeColor=primary?Color.White:ink;
        b.Click+=handler;
    }
    public Trainer(){
        Text="山河道場  |  AI 学習・対戦";
        Font=new Font("Yu Gothic UI",10);
        AutoScaleMode=AutoScaleMode.Dpi;
        AutoScaleDimensions=new SizeF(96,96);
        ClientSize=new Size(876,657);
        FormBorderStyle=FormBorderStyle.FixedSingle;
        MaximizeBox=false;
        StartPosition=FormStartPosition.CenterScreen;
        BackColor=Color.FromArgb(244,247,250);
        ForeColor=ink;
        Put(new Label(),24,14,820,39,"山河道場　AI 学習・対戦").Font=new Font(Font.FontFamily,18,FontStyle.Bold);
        Put(fresh,26,56,158,30,"ゼロから学習");
        Put(resume,186,56,112,30,"追加学習");
        Put(duel,305,56,182,30,"現在のAIで対戦");
        Put(modeHint,495,61,360,26,"相手別の方針はゼロから学習時に更新します。");
        fresh.Checked=true;
        Put(gameLabel,26,94,165,24,"学習戦数 ／ 1 組");
        Put(roundLabel,204,94,215,24,"評価戦数 ／ 1 組");
        Put(games,26,121,156,30,"");
        Put(rounds,204,121,191,30,"");
        games.Maximum=100000; games.Minimum=1; games.Value=2048; games.Increment=128;
        rounds.Maximum=20000; rounds.Minimum=2; rounds.Value=500; rounds.Increment=2;
        games.ValueChanged+=Counts; rounds.ValueChanged+=Counts; resume.CheckedChanged+=Counts;
        Put(count,418,122,200,30,"");
        Put(firstLabel,26,94,165,24,"力士 1（左）");
        Put(secondLabel,214,94,165,24,"力士 2（右）");
        Put(matchLabel,406,94,170,24,"対戦回数");
        Put(first,26,121,175,30,"");
        Put(second,214,121,175,30,"");
        Put(matches,406,121,175,30,"");
        first.DropDownStyle=second.DropDownStyle=ComboBoxStyle.DropDownList;
        string html=File.ReadAllText(Path.Combine(Root,"index.html"));
        foreach(System.Text.RegularExpressions.Match item in System.Text.RegularExpressions.Regex.Matches(html,@"(?m)^\s*name\s*:\s*""([^""]+)""")){
            first.Items.Add(item.Groups[1].Value);
        }
        first.SelectedIndexChanged+=delegate{
            object selected=second.SelectedItem;
            second.Items.Clear();
            foreach(object name in first.Items)if(!name.Equals(first.SelectedItem))second.Items.Add(name);
            if(selected!=null && second.Items.Contains(selected))second.SelectedItem=selected;
            else if(second.Items.Count>0)second.SelectedIndex=0;
        };
        if(first.Items.Count>0)first.SelectedIndex=0;
        matches.Maximum=100000; matches.Minimum=1; matches.Value=100;
        matches.ValueChanged+=Counts;
        ActionButton(run,"学習開始",621,111,126,Start,true);
        ActionButton(stop,"中止",759,111,90,delegate{CancelRun();},false);
        Put(bar,26,164,823,10,"");
        Put(status,26,181,824,30,"ゲームの AI は「ゲームに反映」を押すまで変更されません。");
        Put(table,26,218,823,365,"");
        table.AllowUserToAddRows=false; table.AllowUserToDeleteRows=false;
        table.ReadOnly=true; table.RowHeadersVisible=false; table.AllowUserToResizeRows=false;
        table.AutoSizeColumnsMode=DataGridViewAutoSizeColumnsMode.Fill;
        table.SelectionMode=DataGridViewSelectionMode.FullRowSelect;
        table.BackgroundColor=Color.White;
        table.BorderStyle=BorderStyle.None;
        table.CellBorderStyle=DataGridViewCellBorderStyle.SingleHorizontal;
        table.GridColor=BackColor;
        table.EnableHeadersVisualStyles=false;
        table.ColumnHeadersDefaultCellStyle.BackColor=ink;
        table.ColumnHeadersDefaultCellStyle.ForeColor=Color.White;
        table.ColumnHeadersHeight=34;
        table.RowTemplate.Height=27;
        table.DefaultCellStyle.SelectionBackColor=Color.FromArgb(211,239,234);
        table.DefaultCellStyle.SelectionForeColor=ink;
        foreach(string h in new[]{"力士","評価戦数","勝利/敗北/引き分け","平均対戦時間"})
            table.Columns.Add(h,h);
        table.Columns[2].FillWeight=180;
        for(int i=1;i<table.Columns.Count;i++){
            table.Columns[i].DefaultCellStyle.Alignment=DataGridViewContentAlignment.MiddleCenter;
            table.Columns[i].HeaderCell.Style.Alignment=DataGridViewContentAlignment.MiddleCenter;
            table.Columns[i].SortMode=DataGridViewColumnSortMode.NotSortable;
        }
        table.Columns[2].DefaultCellStyle.BackColor=Color.FromArgb(231,244,241);
        Put(foot,26,600,437,48,"相手別の推奨方針で戦った評価戦の結果です。\n反映後はゲームを再読み込みしてください。");
        ActionButton(restore,"前の AI に戻す",494,600,160,Restore,false);
        ActionButton(apply,"ゲームに反映",668,600,181,Apply,true);
        duel.CheckedChanged+=ModeChanged;
        ModeChanged(null,null);
        timer.Interval=120; timer.Tick+=Poll;
        FormClosing+=delegate{CancelRun();};
    }
    void ModeChanged(object sender,EventArgs e){
        bool match=duel.Checked;
        if(match){
            trainingStatus=status.Text;
            trainingRows.Clear();
            foreach(DataGridViewRow row in table.Rows)trainingRows.Add(row);
        }
        table.Rows.Clear();
        if(!match)foreach(var row in trainingRows)table.Rows.Add(row);
        gameLabel.Visible=roundLabel.Visible=games.Visible=rounds.Visible=count.Visible=!match;
        firstLabel.Visible=secondLabel.Visible=matchLabel.Visible=first.Visible=second.Visible=matches.Visible=match;
        restore.Visible=apply.Visible=!match;
        run.Text=match?"対戦開始":"学習開始";
        modeHint.Text=match?"現在の学習済み AI を使用します。":"相手別の方針はゼロから学習時に更新します。";
        foot.Text=match?"600秒で決着しない場合は引き分けです。":"相手別の推奨方針で戦った評価戦の結果です。\n反映後はゲームを再読み込みしてください。";
        table.Columns[1].HeaderText=match?"対戦回数":"評価戦数";
        status.Text=match?"対戦する2人と回数を選んでください。AIの学習・更新は行いません。":trainingStatus??status.Text;
        bar.Value=0;
        Counts(null,null);
        Buttons();
    }
    void Counts(object sender, EventArgs e){
        total=duel.Checked?(int)matches.Value:66*((int)games.Value+(resume.Checked?1:9)*(int)rounds.Value);
        count.Text="合計 "+total.ToString("N0")+" 戦";
        bar.Maximum=total;
    }
    void Buttons(){
        bool idle=child==null;
        duel.Enabled=first.Enabled=second.Enabled=matches.Enabled=idle;
        fresh.Enabled=resume.Enabled=run.Enabled=games.Enabled=rounds.Enabled=idle;
        stop.Enabled=!idle;
        apply.Enabled=idle && !duel.Checked && folder!=null && table.Rows.Count==12;
        restore.Enabled=idle && !duel.Checked && File.Exists(Backup);
    }
    void Start(object sender,EventArgs e){
        if(duel.Checked && (first.SelectedIndex<0 || second.SelectedIndex<0)){
            status.Text="対戦する2人を選んでください。";return;
        }
        if(!duel.Checked && rounds.Value%2!=0){status.Text="左右の条件を揃えるため、評価戦数は偶数にしてください。";return;}
        Counts(null,null);
        table.Rows.Clear(); if(!duel.Checked)folder=null; matchDone=false; error=null; cancelled=false; bar.Value=0;
        string args=duel.Checked
            ? matches.Value+" --duel="+first.SelectedIndex+","+first.Items.IndexOf(second.SelectedItem)
            : rounds.Value+" --games="+games.Value+(resume.Checked?" --resume":"");
        var info=new ProcessStartInfo("node.exe","compare-rest.cjs "+args+" --preview"){
            WorkingDirectory=DataDir,UseShellExecute=false,CreateNoWindow=true,
            RedirectStandardOutput=true,RedirectStandardError=true,
            StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8
        };
        child=new Process{StartInfo=info};
        child.OutputDataReceived+=delegate(object o,DataReceivedEventArgs a){if(a.Data!=null) messages.Enqueue(a.Data);};
        child.ErrorDataReceived+=delegate(object o,DataReceivedEventArgs a){if(a.Data!=null) messages.Enqueue("ERROR|"+a.Data);};
        try{
            child.Start(); child.BeginOutputReadLine(); child.BeginErrorReadLine();
            status.Text=duel.Checked?"対戦を開始しています…":resume.Checked?"現在の AI から追加学習を開始しています…":"ゼロから学習を開始しています…"; timer.Start();
        }catch(Exception ex){child.Dispose();child=null;status.Text="Node.js を起動できません。"+ex.Message;}
        Buttons();
    }
    void CancelRun(){
        if(child==null)return;
        cancelled=true;
        try{if(!child.HasExited)child.Kill();}catch(InvalidOperationException){}
    }
    void Poll(object sender,EventArgs e){
        bool done=child.HasExited;
        if(done)child.WaitForExit();
        string msg;
        while(messages.TryDequeue(out msg)){
            string[] p=msg.Split('|');
            if(p[0]=="PROGRESS"){
                bar.Value=Math.Min(total,int.Parse(p[1]));
                status.Text=String.Format("対戦中　{0:N0} / {1:N0} 戦　　{2}",bar.Value,total,p[2]);
            }else if(p[0]=="ROW"){
                var v=p[2].Split(',');
                if(v.Length!=6){error="評価結果の形式が正しくありません。";continue;}
                table.Rows.Add(v[0],v[1]+"戦",v[2]+"% / "+v[3]+"% / "+v[4]+"%",v[5]+" 秒");
            }else if(p[0]=="DONE"){
                if(duel.Checked)matchDone=p[1]=="duel";
                else folder=p[1];
            }
            else if(p[0]=="ERROR" && error==null)error=p[1];
        }
        if(!done)return;
        timer.Stop();
        if(duel.Checked){
            if(cancelled || child.ExitCode!=0 || !matchDone || table.Rows.Count!=2){
                table.Rows.Clear();
                status.Text=cancelled?"対戦を中止しました。":"対戦失敗　"+error;
            }else{
                bar.Value=total;table.ClearSelection();
                status.Text=first.Text+" 対 "+second.Text+"　"+total.ToString("N0")+" 戦 完了";
            }
        }else if(cancelled || child.ExitCode!=0 || folder==null || table.Rows.Count!=12){
            folder=null;
            status.Text=cancelled?"中止しました。ゲームの AI は変更されていません。":"学習失敗　"+error;
        }else{
            bar.Value=total;table.ClearSelection();
            status.Text=(resume.Checked?"追加学習":"ゼロから学習")+" 完了　"+total.ToString("N0")+" 戦　　保存先  data/training-runs/"+Path.GetFileName(folder);
        }
        child.Dispose();child=null;Buttons();
    }
    static void ReplaceModel(string source){
        string temp=Model+"."+Guid.NewGuid().ToString("N")+".tmp";
        File.Copy(source,temp);
        try{
            if(File.Exists(Model))File.Replace(temp,Model,Backup);
            else File.Move(temp,Model);
        }finally{if(File.Exists(temp))File.Delete(temp);}
    }
    void Apply(object sender,EventArgs e){
        try{
            ReplaceModel(Path.Combine(folder,"ai-data.js"));
            folder=null;
            status.Text="ゲームに反映しました。更新前の AI は data/ai-data.js.bak に保存しました。";
        }catch(Exception ex){status.Text="反映できませんでした。"+ex.Message;}
        Buttons();
    }
    void Restore(object sender, EventArgs e){
        try{
            ReplaceModel(Backup);
            status.Text="前の AI に戻しました。もう一度押すと切り替え前の AI に戻ります。";
        }catch(Exception ex){status.Text="復元できませんでした。"+ex.Message;}
        Buttons();
    }
    [STAThread] static void Main(){
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new Trainer());
    }
}
