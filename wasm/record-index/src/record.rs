//! 棋譜の木構造。tsshogi の Record の goto・append・resetAllBranchSelection と同じ動作をする。
//!
//! インデクスに入れるのは本譜だけだが、KIF の変化は手数を指定して木に追加されるため、
//! 本譜を正しく求めるには tsshogi と同じ規則で木を組み立てる必要がある。

use shogihome_shogi::board::Board;
use shogihome_shogi::moves::{do_move, undo_move, Move};

/// 特殊な指し手の種類 (tsshogi の SpecialMoveType)。値はインデクスの nextMove にも使う。
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum SpecialType {
    /// tsshogi の anySpecialMove (名前で区別する)
    Any = 0,
    Interrupt = 1,
    Resign = 2,
    MaxMoves = 3,
    Impass = 4,
    Draw = 5,
    RepetitionDraw = 6,
    Mate = 7,
    NoMate = 8,
    Timeout = 9,
    FoulWin = 10,
    FoulLose = 11,
    EnteringOfKing = 12,
    WinByDefault = 13,
    LoseByDefault = 14,
    Try = 15,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub enum NodeMove {
    Root,
    Move(Move),
    Special(SpecialType, String),
}

impl NodeMove {
    pub fn special(t: SpecialType) -> NodeMove {
        NodeMove::Special(t, String::new())
    }

    pub fn any(name: String) -> NodeMove {
        NodeMove::Special(SpecialType::Any, name)
    }

    fn same(&self, other: &NodeMove) -> bool {
        match (self, other) {
            (NodeMove::Move(a), NodeMove::Move(b)) => a == b,
            (NodeMove::Special(SpecialType::Any, a), NodeMove::Special(SpecialType::Any, b)) => a == b,
            (NodeMove::Special(a, _), NodeMove::Special(b, _)) => a == b,
            _ => false,
        }
    }
}

struct Node {
    ply: u32,
    prev: Option<usize>,
    children: Vec<usize>,
    /// children のうち選択されている (activeBranch の) もの
    active: usize,
    mv: NodeMove,
}

pub struct Record {
    nodes: Vec<Node>,
    current: usize,
    position: Board,
}

impl Record {
    pub fn new(initial: Board) -> Record {
        Record {
            nodes: vec![Node {
                ply: 0,
                prev: None,
                children: Vec::new(),
                active: 0,
                mv: NodeMove::Root,
            }],
            current: 0,
            position: initial,
        }
    }

    pub fn position(&self) -> &Board {
        &self.position
    }

    pub fn current_move(&self) -> &NodeMove {
        &self.nodes[self.current].mv
    }

    pub fn current_ply(&self) -> u32 {
        self.nodes[self.current].ply
    }

    fn go_back(&mut self) -> bool {
        let Some(prev) = self.nodes[self.current].prev else {
            return false;
        };
        if let NodeMove::Move(m) = &self.nodes[self.current].mv {
            let m = *m;
            undo_move(&mut self.position, &m);
        }
        self.current = prev;
        true
    }

    fn go_forward(&mut self) -> bool {
        let node = &self.nodes[self.current];
        if node.children.is_empty() {
            return false;
        }
        self.current = node.children[node.active];
        if let NodeMove::Move(m) = &self.nodes[self.current].mv {
            let m = *m;
            do_move(&mut self.position, &m);
        }
        true
    }

    /// tsshogi の Record.goto。選択されている経路上で指定した手数まで移動する。
    pub fn goto(&mut self, ply: i64) {
        while ply < self.current_ply() as i64 {
            if !self.go_back() {
                break;
            }
        }
        while ply > self.current_ply() as i64 {
            if !self.go_forward() {
                break;
            }
        }
    }

    /// tsshogi の Record.append(move, { ignoreValidation: true })。
    pub fn append(&mut self, mv: NodeMove) -> bool {
        if let NodeMove::Move(m) = &mv {
            if !do_move(&mut self.position, m) {
                return false;
            }
        }
        // 特殊な指し手のノードの場合は前のノードに戻る。
        if self.current != 0 && !matches!(self.nodes[self.current].mv, NodeMove::Move(_)) {
            self.go_back();
        }
        let parent = self.current;
        // 同じ指し手が既に存在する場合はそのノードへ移動する。
        if let Some(i) = self.nodes[parent].children.iter().position(|&c| self.nodes[c].mv.same(&mv)) {
            self.nodes[parent].active = i;
            self.current = self.nodes[parent].children[i];
            return true;
        }
        let index = self.nodes.len();
        self.nodes.push(Node {
            ply: self.nodes[parent].ply + 1,
            prev: Some(parent),
            children: Vec::new(),
            active: 0,
            mv,
        });
        let parent_node = &mut self.nodes[parent];
        parent_node.children.push(index);
        parent_node.active = parent_node.children.len() - 1;
        self.current = index;
        true
    }

    /// 本譜の局面と次の指し手を、手数 0 から順に返す。
    ///
    /// tsshogi が棋譜を読み込んだ後と同じく、選択中の経路を手数 0 まで戻ってから本譜
    /// (各ノードの最初の子) をたどる。手番と違う側の駒を動かす不正な棋譜では、
    /// tsshogi の undoMove が盤面を書き換えるため、初期局面から指し直した結果とは一致しない。
    /// 前例ビューア (tsshogi) と同じ局面にするため、その動作もそのまま再現する。
    pub fn mainline(&mut self) -> Vec<(Board, Option<NodeMove>)> {
        self.goto(0);
        for node in self.nodes.iter_mut() {
            node.active = 0;
        }
        let mut result = Vec::new();
        loop {
            let next = self.nodes[self.current]
                .children
                .first()
                .map(|&c| self.nodes[c].mv.clone());
            result.push((self.position.clone(), next.clone()));
            match next {
                Some(NodeMove::Move(_)) => {
                    self.go_forward();
                }
                _ => break,
            }
        }
        result
    }
}
