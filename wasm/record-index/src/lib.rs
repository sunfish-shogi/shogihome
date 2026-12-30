//! ShogiHome の棋譜インデクス (前例検索) の WebAssembly モジュール。
//!
//! 棋譜を読み込み、本譜の局面のハッシュとメタ情報を JavaScript に返す。
//! JavaScript からは src/background/record-index/wasm.ts のラッパーを通して使う。
//! 仕様は specs/record-index.md を参照。

pub mod csa;
pub mod game;
pub mod ki2;
pub mod kif;
pub mod record;
pub mod text;

use game::{Game, IndexedGame};
use shogihome_shogi::board::Board;
use shogihome_shogi::zobrist;
use std::cell::RefCell;

/// 棋譜の形式 (record_index の format 引数)
pub const FORMAT_KIF: u32 = 1;
pub const FORMAT_KI2: u32 = 2;
pub const FORMAT_CSA: u32 = 3;

/// パーサーのバージョン。読み込みの規則を変えたら上げる (specs/record-index.md の「形式とパーサーのバージョン」)。
pub const PARSER_VERSION: u32 = 1;

/// record_index の結果の形式のバージョン
const RESULT_VERSION: u32 = 1;

#[derive(Default)]
struct State {
    result: Vec<u8>,
    error: String,
}

thread_local! {
    static STATE: RefCell<State> = RefCell::new(State::default());
}

fn with_state<R>(f: impl FnOnce(&mut State) -> R) -> R {
    STATE.with(|s| f(&mut s.borrow_mut()))
}

fn finish(result: Result<Vec<u8>, String>) -> i32 {
    with_state(|state| match result {
        Ok(data) => {
            state.result = data;
            state.error.clear();
            0
        }
        Err(e) => {
            state.result.clear();
            state.error = e;
            -1
        }
    })
}

/// 引数として渡されたメモリを UTF-8 の文字列として読む。
///
/// # Safety
/// ptr は ri_alloc で確保した len バイトの領域を指していなければならない。
unsafe fn input_str<'a>(ptr: *const u8, len: u32) -> Result<&'a str, String> {
    let bytes = std::slice::from_raw_parts(ptr, len as usize);
    std::str::from_utf8(bytes).map_err(|e| format!("invalid UTF-8: {}", e))
}

#[no_mangle]
pub extern "C" fn ri_alloc(len: u32) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(len.max(1) as usize);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// # Safety
/// ptr と len は ri_alloc で確保したものでなければならない。
#[no_mangle]
pub unsafe extern "C" fn ri_free(ptr: *mut u8, len: u32) {
    drop(Vec::from_raw_parts(ptr, 0, len.max(1) as usize));
}

#[no_mangle]
pub extern "C" fn ri_result_ptr() -> *const u8 {
    with_state(|s| s.result.as_ptr())
}

#[no_mangle]
pub extern "C" fn ri_result_len() -> u32 {
    with_state(|s| s.result.len() as u32)
}

#[no_mangle]
pub extern "C" fn ri_error_ptr() -> *const u8 {
    with_state(|s| s.error.as_ptr())
}

#[no_mangle]
pub extern "C" fn ri_error_len() -> u32 {
    with_state(|s| s.error.len() as u32)
}

#[no_mangle]
pub extern "C" fn ri_parser_version() -> u32 {
    PARSER_VERSION
}

#[no_mangle]
pub extern "C" fn ri_zobrist_version() -> u32 {
    zobrist::ZOBRIST_VERSION
}

pub fn import(format: u32, text: &str) -> Result<Game, String> {
    match format {
        FORMAT_KIF => kif::import_kif(text),
        FORMAT_KI2 => kif::import_ki2(text),
        FORMAT_CSA => csa::import_csa(text),
        _ => Err(format!("unsupported format: {}", format)),
    }
}

fn push_u16(out: &mut Vec<u8>, v: u16) {
    out.extend_from_slice(&v.to_le_bytes());
}

fn push_u32(out: &mut Vec<u8>, v: u32) {
    out.extend_from_slice(&v.to_le_bytes());
}

fn push_str(out: &mut Vec<u8>, s: &str) {
    push_u32(out, s.len() as u32);
    out.extend_from_slice(s.as_bytes());
}

/// record_index の結果を符号化する (すべてリトルエンディアン)。
///
/// ```text
/// u32 結果の形式のバージョン
/// u32 エントリーの数 n
/// n × { u64 局面のハッシュ, u16 手数, u16 nextMove }
/// u8  結果 (0: 不明, 1: 先手勝, 2: 後手勝, 3: 引き分け)
/// u32 日付 (1970-01-01 からの日数。0xffffffff は不明)
/// 4 × { u32 バイト数, UTF-8 } 先手名・後手名・棋戦・開始日時
/// ```
pub fn encode_indexed_game(g: &IndexedGame) -> Vec<u8> {
    let mut out = Vec::with_capacity(16 + g.entries.len() * 12 + 256);
    push_u32(&mut out, RESULT_VERSION);
    push_u32(&mut out, g.entries.len() as u32);
    for e in &g.entries {
        out.extend_from_slice(&e.hash.to_le_bytes());
        push_u16(&mut out, e.ply);
        push_u16(&mut out, e.next_move);
    }
    out.push(g.result as u8);
    push_u32(&mut out, g.date);
    push_str(&mut out, &g.black);
    push_str(&mut out, &g.white);
    push_str(&mut out, &g.tournament);
    push_str(&mut out, &g.start_datetime);
    out
}

/// 棋譜 (UTF-8 の文字列) を読み込み、インデクスに入れる情報を結果に書く。
/// 成功した場合は 0、失敗した場合は -1 を返す (エラーの内容は ri_error_ptr で読む)。
///
/// # Safety
/// ptr は ri_alloc で確保した len バイトの領域を指していなければならない。
#[no_mangle]
pub unsafe extern "C" fn ri_index_record(format: u32, ptr: *const u8, len: u32) -> i32 {
    let result = input_str(ptr, len)
        .and_then(|text| import(format, text))
        .map(|game| encode_indexed_game(&game.index()));
    finish(result)
}

/// 棋譜を読み込み、本譜の局面の SFEN (手数は常に 1) を改行区切りで結果に書く。
/// tsshogi と同じ局面を読めているかをテストで確かめるために使う。
///
/// # Safety
/// ptr は ri_alloc で確保した len バイトの領域を指していなければならない。
#[no_mangle]
pub unsafe extern "C" fn ri_debug_positions(format: u32, ptr: *const u8, len: u32) -> i32 {
    let result = input_str(ptr, len).and_then(|text| import(format, text)).map(|game| {
        let indexed = game.index();
        let sfens: Vec<String> = indexed.positions.iter().map(|b| b.to_sfen()).collect();
        sfens.join("\n").into_bytes()
    });
    finish(result)
}

/// SFEN の局面のハッシュ (u64、リトルエンディアン) を結果に書く。
///
/// # Safety
/// ptr は ri_alloc で確保した len バイトの領域を指していなければならない。
#[no_mangle]
pub unsafe extern "C" fn ri_hash_sfen(ptr: *const u8, len: u32) -> i32 {
    let result = input_str(ptr, len).and_then(|sfen| {
        let board = Board::parse_sfen(sfen).ok_or_else(|| format!("invalid SFEN: {}", sfen))?;
        Ok(zobrist::hash(&board).to_le_bytes().to_vec())
    });
    finish(result)
}

/// セグメントのエントリーの大きさ (バイト)
pub const ENTRY_SIZE: usize = 16;

/// セグメントのエントリー (u64 局面のハッシュ, u32 gameId, u16 手数, u16 nextMove。リトルエンディアン) を、
/// (ハッシュ, gameId, 手数) の順に並べ替える。
pub fn sort_entries(data: &mut [u8]) {
    let (entries, rest) = data.as_chunks_mut::<ENTRY_SIZE>();
    debug_assert!(rest.is_empty());
    entries.sort_unstable_by_key(|e| {
        (
            u64::from_le_bytes(e[0..8].try_into().unwrap()),
            u32::from_le_bytes(e[8..12].try_into().unwrap()),
            u16::from_le_bytes(e[12..14].try_into().unwrap()),
        )
    });
}

/// ptr から count 個のセグメントのエントリーをその場で並べ替える。
///
/// # Safety
/// ptr は ri_alloc で確保した count * 16 バイトの領域を指していなければならない。
#[no_mangle]
pub unsafe extern "C" fn ri_sort_entries(ptr: *mut u8, count: u32) {
    let data = std::slice::from_raw_parts_mut(ptr, count as usize * ENTRY_SIZE);
    sort_entries(data);
}

#[cfg(test)]
mod tests {
    use super::*;
    use game::GameResult;

    const SAMPLE: &str = "\
# ---- 棋譜ファイル ----
開始日時：2024/05/01 10:00:00
棋戦：テスト棋戦
手合割：平手
先手：先手さん
後手：後手さん
手数----指手---------消費時間--
   1 ７六歩(77)   ( 0:01/00:00:01)
   2 ３四歩(33)   ( 0:01/00:00:01)
   3 ２二角成(88) ( 0:01/00:00:02)
   4 同　銀(31)   ( 0:01/00:00:02)
   5 ４五角打     ( 0:01/00:00:03)
   6 投了
まで5手で先手の勝ち

変化：3手
   3 ２六歩(27)   ( 0:01/00:00:02)
   4 ８四歩(83)   ( 0:01/00:00:02)
";

    #[test]
    fn kif_mainline() {
        let game = kif::import_kif(SAMPLE).unwrap();
        let g = game.index();
        let sfens: Vec<String> = g.positions.iter().map(|b| b.to_sfen()).collect();
        assert_eq!(sfens.len(), 6);
        assert_eq!(sfens[0], shogihome_shogi::board::STANDARD_SFEN);
        assert_eq!(sfens[4], "lnsgkg1nl/1r5s1/pppppp1pp/6p2/9/2P6/PP1PPPPPP/7R1/LNSGKGSNL b Bb 1");
        assert_eq!(sfens[5], "lnsgkg1nl/1r5s1/pppppp1pp/6p2/5B3/2P6/PP1PPPPPP/7R1/LNSGKGSNL w b 1");
        assert_eq!(g.entries.len(), 6);
        assert_eq!(g.entries[0].ply, 0);
        assert_eq!(g.entries[5].next_move, game::NEXT_MOVE_SPECIAL | record::SpecialType::Resign as u16);
        assert_eq!(g.result, GameResult::BlackWin);
        assert_eq!(g.date, 19844);
        assert_eq!(g.black, "先手さん");
        assert_eq!(g.white, "後手さん");
        assert_eq!(g.tournament, "テスト棋戦");
        assert_eq!(g.start_datetime, "2024/05/01 10:00:00");
    }

    #[test]
    fn kif_errors() {
        assert!(kif::import_kif("   1 ７六歩(78)\n").is_err());
        assert!(kif::import_kif("   0 ７六歩(77)\n").is_err());
        assert!(kif::import_kif("   1 ７六歩(77)\n手合割：平手\n").is_err());
        assert!(kif::import_kif("▲７六歩\n").is_err());
        assert!(kif::import_kif("   1 同　歩(77)\n").is_err());
    }

    #[test]
    fn repeated_position_is_recorded_once() {
        let kif = "\
   1 ５八玉(59)
   2 ５二玉(51)
   3 ５九玉(58)
   4 ５一玉(52)
   5 ５八玉(59)
";
        let g = kif::import_kif(kif).unwrap().index();
        assert_eq!(g.positions.len(), 6);
        let plies: Vec<u16> = g.entries.iter().map(|e| e.ply).collect();
        assert_eq!(plies, vec![0, 1, 2, 3]);
    }

    #[test]
    fn sort() {
        let mut data = Vec::new();
        for (hash, game, ply) in [(3u64, 1u32, 5u16), (1, 2, 0), (3, 0, 9), (1, 2, 1), (u64::MAX, 0, 0)] {
            data.extend_from_slice(&hash.to_le_bytes());
            data.extend_from_slice(&game.to_le_bytes());
            data.extend_from_slice(&ply.to_le_bytes());
            data.extend_from_slice(&0u16.to_le_bytes());
        }
        sort_entries(&mut data);
        let keys: Vec<(u64, u32, u16)> = data
            .chunks(ENTRY_SIZE)
            .map(|e| {
                (
                    u64::from_le_bytes(e[0..8].try_into().unwrap()),
                    u32::from_le_bytes(e[8..12].try_into().unwrap()),
                    u16::from_le_bytes(e[12..14].try_into().unwrap()),
                )
            })
            .collect();
        assert_eq!(keys, vec![(1, 2, 0), (1, 2, 1), (3, 0, 9), (3, 1, 5), (u64::MAX, 0, 0)]);
    }
}
