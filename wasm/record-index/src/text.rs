//! 棋譜の文字列の変換。tsshogi の text.ts と同じ対応表を使う。

use shogihome_shogi::board::*;

/// tsshogi の stringToNumber
pub fn string_to_number(s: &str) -> Option<u32> {
    Some(match s {
        "1" | "１" | "一" => 1,
        "2" | "２" | "二" => 2,
        "3" | "３" | "三" => 3,
        "4" | "４" | "四" => 4,
        "5" | "５" | "五" => 5,
        "6" | "６" | "六" => 6,
        "7" | "７" | "七" => 7,
        "8" | "８" | "八" => 8,
        "9" | "９" | "九" => 9,
        "十" => 10,
        "十一" => 11,
        "十二" => 12,
        "十三" => 13,
        "十四" => 14,
        "十五" => 15,
        "十六" => 16,
        "十七" => 17,
        "十八" => 18,
        _ => return None,
    })
}

pub fn char_to_number(c: char) -> Option<u32> {
    let mut buf = [0u8; 4];
    string_to_number(c.encode_utf8(&mut buf))
}

/// tsshogi の stringToPieceType
pub fn string_to_piece_type(s: &str) -> Option<u8> {
    Some(match s {
        "王" | "玉" => KING,
        "飛" => ROOK,
        "龍" | "竜" => DRAGON,
        "角" => BISHOP,
        "馬" => HORSE,
        "金" => GOLD,
        "銀" => SILVER,
        "成銀" | "全" => PROM_SILVER,
        "桂" => KNIGHT,
        "成桂" | "圭" => PROM_KNIGHT,
        "香" => LANCE,
        "成香" | "杏" => PROM_LANCE,
        "歩" => PAWN,
        "と" => PROM_PAWN,
        _ => return None,
    })
}

pub fn char_to_piece_type(c: char) -> Option<u8> {
    let mut buf = [0u8; 4];
    string_to_piece_type(c.encode_utf8(&mut buf))
}

/// JavaScript の String.prototype.trim と同じ文字を取り除く。
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// 全ての空白文字を取り除く (JavaScript の `/[\s\u3000]/g` に相当する)。
pub fn remove_spaces(s: &str) -> String {
    s.chars().filter(|&c| !c.is_whitespace() && c != '\u{feff}').collect()
}
