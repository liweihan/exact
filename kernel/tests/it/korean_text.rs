//! A Korean word is kept whole across a line break (textflow's
//! `keeps_korean_word`), so every line breaker reads a Hangul paragraph's
//! `overflow-wrap: normal` as `anywhere` ([`OverflowWrap::used`]), as the
//! web shell's Korean page has both: a word longer than its line breaks
//! inside, between its syllables, rather than past its box. The computed
//! value stays what the author said; text without Hangul, and an authored
//! `break-word`, keep it.
use exact_kernel::*;

fn style(rows: &[(StyleId, &str)]) -> Box<StyleProps> {
    let mut s = StyleProps::default();
    for (id, text) in rows {
        let value = match text.parse::<f64>() {
            Ok(n) => StyleValue::Number(n),
            Err(_) => StyleValue::Text((*text).into()),
        };
        s.set_dynamic(*id, &value).unwrap();
    }
    Box::new(s)
}

fn view(id: u32, node_type: NodeType) -> Op {
    Op::CreateView { id, node_type }
}

fn text(id: u32, value: &str) -> Op {
    Op::SetProp {
        id,
        prop: PropId::Text,
        value: PropValue::Str(value.into()),
    }
}

/// Root 1, a column, holds boxes 40 wide, each with one six-letter word:
/// Korean (3 in 2), Latin (5 in 4), Korean under an authored
/// `overflow-wrap: break-word` (7 in 6), and Korean as the inline run 9 of
/// the text 8 (in 10).
fn tree() -> Kernel {
    let mut k = Kernel::with_monospace();
    let mut ops = vec![view(1, NodeType::View)];
    for (box_, leaf, word) in [(2, 3, "돌아오는지는"), (4, 5, "abcdef"), (6, 7, "돌아오는지는")] {
        ops.extend([
            view(box_, NodeType::View),
            Op::SetStyle {
                id: box_,
                patch: style(&[(StyleId::Width, "40")]),
            },
            view(leaf, NodeType::Text),
            text(leaf, word),
            Op::SetChildren {
                id: box_,
                children: vec![leaf],
            },
        ]);
    }
    ops.extend([
        Op::SetStyle {
            id: 6,
            patch: style(&[(StyleId::OverflowWrap, "break-word")]),
        },
        view(10, NodeType::View),
        Op::SetStyle {
            id: 10,
            patch: style(&[(StyleId::Width, "40")]),
        },
        view(8, NodeType::Text),
        view(9, NodeType::Text),
        text(9, "돌아오는지는"),
        Op::SetChildren {
            id: 8,
            children: vec![9],
        },
        Op::SetChildren {
            id: 10,
            children: vec![8],
        },
        Op::SetChildren {
            id: 1,
            children: vec![2, 4, 6, 10],
        },
        Op::AttachRoot { id: 1 },
    ]);
    k.apply(0, 0, &ops).unwrap();
    k.compute_layout(1, Offer::definite(400., 400.)).unwrap();
    k
}

#[test]
fn a_korean_word_longer_than_its_line_breaks_inside_its_box() {
    let k = tree();
    let height = |id| k.node(id).unwrap().frame.height;
    for (id, what) in [
        (3, "a Korean word"),
        (8, "a paragraph whose Korean word is an inline run's"),
        (7, "a Korean word under an authored break-word"),
    ] {
        assert!(
            height(id) > height(5),
            "{what} takes more than one line ({} against the Latin word's {})",
            height(id),
            height(5)
        );
    }
    let wrap = |id| k.node(id).unwrap().paragraph().overflow_wrap;
    assert_eq!(wrap(3), OverflowWrap::Normal, "the computed value is the author's");
    assert_eq!(wrap(7), OverflowWrap::BreakWord);
}

#[test]
fn only_normal_over_hangul_is_read_as_anywhere() {
    let used = |wrap: OverflowWrap, texts: &[&str]| wrap.used(texts.iter().copied());
    assert_eq!(used(OverflowWrap::Normal, &["abc ", "돌아오는지는"]), OverflowWrap::Anywhere);
    assert_eq!(used(OverflowWrap::Normal, &["abcdef", "日本語"]), OverflowWrap::Normal);
    assert_eq!(used(OverflowWrap::BreakWord, &["돌아오는지는"]), OverflowWrap::BreakWord);
}
