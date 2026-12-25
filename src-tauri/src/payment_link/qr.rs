//! Reading the QR code in a picture, for Send.
//!
//! Uses rxing, a Rust port of ZXing, as Neptune Onyx does. A generation
//! address makes a code of version 40, the densest there is, so the reader is
//! asked to look hard. The page decodes the picture and sends its grey levels.

use rxing::helpers;
use rxing::BarcodeFormat;
use rxing::DecodeHints;

/// The most pixels a picture may have. The page scales larger ones down.
pub(crate) const MAX_PIXELS: u64 = 4096 * 4096;

/// The text of the QR code in a greyscale picture, one byte a pixel, rows
/// from the top. None when there is no code, or the pixels do not match the
/// size.
pub(crate) fn read(luma: Vec<u8>, width: u32, height: u32) -> Option<String> {
    let pixels = u64::from(width) * u64::from(height);
    if pixels == 0 || pixels > MAX_PIXELS || luma.len() as u64 != pixels {
        return None;
    }
    let mut hints = DecodeHints {
        TryHarder: Some(true),
        ..DecodeHints::default()
    };
    helpers::detect_in_luma_with_hints(
        luma,
        width,
        height,
        Some(BarcodeFormat::QR_CODE),
        &mut hints,
    )
    .ok()
    .map(|found| found.getText().to_string())
    .filter(|text| !text.is_empty())
}

#[cfg(test)]
mod tests {
    use neptune_primitives::network::Network;
    use rxing::qrcode::QRCodeWriter;
    use rxing::EncodeHints;
    use rxing::Writer;

    use super::*;
    use crate::payment_link::parse;

    fn vector_address(name: &str) -> String {
        let vectors: serde_json::Value =
            serde_json::from_str(include_str!("nip2-vectors.json")).unwrap();
        vectors[name].as_str().unwrap().to_string()
    }

    /// A screenshot-like picture: the code at `scale` pixels a module, its
    /// quiet zone included, placed off centre on a larger white background.
    fn picture_of(text: &str, scale: u32) -> (Vec<u8>, u32, u32) {
        let hints = EncodeHints {
            ErrorCorrection: Some("L".to_string()),
            Margin: Some("4".to_string()),
            ..EncodeHints::default()
        };
        let matrix = QRCodeWriter
            .encode_with_hints(text, &BarcodeFormat::QR_CODE, 0, 0, &hints)
            .unwrap();
        let (side, offset) = (matrix.getWidth() * scale, 37);
        let (width, height) = (side + 2 * offset + 101, side + 2 * offset);
        let mut luma = vec![255u8; (width * height) as usize];
        for y in 0..side {
            for x in 0..side {
                if matrix.get(x / scale, y / scale) {
                    luma[((y + offset) * width + x + offset) as usize] = 0;
                }
            }
        }
        (luma, width, height)
    }

    #[test]
    fn reads_the_wallets_own_saved_image() {
        // Made as Save image makes it, for a request with an amount, a name
        // and a note: an alphanumeric segment, then a byte segment.
        let picture = image::load_from_memory(include_bytes!("testdata/saved-request.png"))
            .unwrap()
            .to_luma8();
        let (width, height) = picture.dimensions();
        let text = read(picture.into_raw(), width, height).unwrap();
        let address = vector_address("addr");
        assert_eq!(
            text,
            format!(
                "NEPTUNECASH:{}?amount=25&label=Alice%27s%20shop&message=Invoice%2012",
                address.to_uppercase()
            )
        );
        let request = parse(&text, Network::Main).unwrap();
        assert_eq!(request.address, address);
        assert_eq!(request.label.as_deref(), Some("Alice's shop"));
        assert_eq!(request.message.as_deref(), Some("Invoice 12"));
    }

    #[test]
    fn reads_codes_inside_larger_pictures() {
        for text in [
            format!("NEPTUNECASH:{}", vector_address("addr").to_uppercase()),
            format!("neptunecash:{}?amount=1.5", vector_address("addr_ech")),
            format!("NPT:{}", vector_address("addr_view").to_uppercase()),
        ] {
            let (luma, width, height) = picture_of(&text, 3);
            assert_eq!(read(luma, width, height), Some(text));
        }
    }

    #[test]
    fn nothing_to_read() {
        assert_eq!(read(vec![255; 600 * 400], 600, 400), None);
        assert_eq!(read(vec![0; 99], 10, 10), None);
        assert_eq!(read(vec![], 0, 0), None);
        // Refused before its pixels would be looked at.
        assert_eq!(read(vec![0; 16], 4097, 4096), None);
    }
}
