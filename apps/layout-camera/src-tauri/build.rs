use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use std::fs;
use std::path::PathBuf;

const WINDOWS_ICON_ICO_BASE64: &str = "AAABAAEAICAAAAAAIAA0AQAAFgAAAIlQTkcNChoKAAAADUlIRFIAAAAgAAAAIAgGAAAAc3p69AAAAPtJREFUeJztlk0KwjAQhaciWStEstGz5RI5Ri/Rs7kKFtxno6spaZz8DdRR6INASELf1+nMpMNJX18gqIOk+Q6wAwAAHFsPehuK+2ZSLICmCNTMW8+wAbaUOMCQ64TckJZE5ckHwBbGJZDmKkilRj+na8EZ3fucVQ60vj1lXlkHNXrSpzsJ0eR8uel0UBCxcTxnAcTm1H4OoqRmAMrc27CMHERwZtmL5yh2Eqb54m3ItmPKGCXeiP4XIA039zZcdcJaH6hVAQDA83HH5Cs2JQTuigA+FE245rG6qyA4o9Xo5xxEbztm5UDOhHMXiN+G4mX4ez8k35b4J9gB3tdndUEIDyrfAAAAAElFTkSuQmCC";

fn main() {
    let icons_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("icons");
    let windows_icon = icons_dir.join("icon.ico");
    if !windows_icon.exists() {
        fs::create_dir_all(&icons_dir).expect("could not create Tauri icon directory");
        let icon_bytes = STANDARD
            .decode(WINDOWS_ICON_ICO_BASE64)
            .expect("embedded Windows icon must be valid base64");
        fs::write(&windows_icon, icon_bytes).expect("could not write Windows icon");
    }
    tauri_build::build()
}
