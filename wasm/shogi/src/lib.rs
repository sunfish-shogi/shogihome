//! ShogiHome の WebAssembly モジュールが共有する、局面と指し手の基本的な処理。
//!
//! 定跡 (wasm/book) と棋譜インデクス (wasm/record-index) から使う。
//! tsshogi と同じ結果を得るため、規則は tsshogi の実装に合わせている。

pub mod attack;
pub mod board;
pub mod moves;
pub mod zobrist;
