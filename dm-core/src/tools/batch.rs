use regex::Regex;

const MAX_EXPANDED_URLS: usize = 2000;

/// Expands multi-line URLs and IDM wildcard ranges like:
///   https://example.com/page_[001-050].jpg
///   https://example.com/archive_[a-f].zip
pub fn expand_batch_pattern(input: &str) -> Vec<String> {
    let range_re = Regex::new(r"\[([0-9]+)-([0-9]+)\]|\[([a-zA-Z])-([a-zA-Z])\]").unwrap();
    let mut results = Vec::new();

    for raw_line in input.lines() {
        let line = raw_line.trim();
        if line.is_empty() || (!line.starts_with("http://") && !line.starts_with("https://")) {
            continue;
        }

        if let Some(caps) = range_re.captures(line) {
            let full = caps.get(0).unwrap();
            let prefix = &line[..full.start()];
            let suffix = &line[full.end()..];

            if let (Some(start_m), Some(end_m)) = (caps.get(1), caps.get(2)) {
                let start_str = start_m.as_str();
                let end_str = end_m.as_str();
                if let (Ok(s), Ok(e)) = (start_str.parse::<u64>(), end_str.parse::<u64>()) {
                    let width = if start_str.starts_with('0') {
                        start_str.len()
                    } else {
                        0
                    };
                    let (lo, hi) = if s <= e { (s, e) } else { (e, s) };
                    for n in lo..=hi {
                        if results.len() >= MAX_EXPANDED_URLS {
                            return results;
                        }
                        let token = if width > 0 {
                            format!("{:0width$}", n, width = width)
                        } else {
                            n.to_string()
                        };
                        results.push(format!("{}{}{}", prefix, token, suffix));
                    }
                    continue;
                }
            } else if let (Some(c1_m), Some(c2_m)) = (caps.get(3), caps.get(4)) {
                let c1 = c1_m.as_str().as_bytes()[0];
                let c2 = c2_m.as_str().as_bytes()[0];
                let (lo, hi) = if c1 <= c2 { (c1, c2) } else { (c2, c1) };
                for b in lo..=hi {
                    if results.len() >= MAX_EXPANDED_URLS {
                        return results;
                    }
                    results.push(format!("{}{}{}", prefix, b as char, suffix));
                }
                continue;
            }
        }

        if results.len() < MAX_EXPANDED_URLS {
            results.push(line.to_string());
        }
    }

    results
}
