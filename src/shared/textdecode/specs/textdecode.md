# textdecode

## Purpose
Decode a byte chunk into Chinese text: the reader decoding TXT and vcp reading subtitles both ask it the same thing.
The criterion is "does it come out as that human-readable sentence", not which internal branch ran.
For why the order cannot be swapped, see [../architecture.md](../../../docs/architecture.md) §8.2.

### Requirement: anything carrying a BOM is judged by the BOM first
The BOM is the encoding the file declares for itself — listen to that declaration first.
Leaving UTF-16 as the last fallback is wrong: UTF-16 Chinese bytes often also "succeed" under strict UTF-8,
so what gets handed out is mojibake and UTF-16 never gets a turn.

#### Scenario: TD-001 a UTF-16LE BOM file decodes to Chinese
- **WHEN** decoding a UTF-16LE Chinese byte chunk that starts with `FF FE`
- **THEN** the result is that Chinese sentence (网络), not mojibake
- **AND** the result contains no replacement character

#### Scenario: TD-002 a UTF-16BE BOM file is judged by the BOM the same way
- **WHEN** decoding a UTF-16BE Chinese byte chunk that starts with `FE FF`
- **THEN** the result is the same Chinese sentence; the byte order does not trip it up

#### Scenario: TD-003 the BOM is checked before UTF-8, the original defect stays fixed
- **WHEN** the same UTF-16LE Chinese bytes could be "decoded" into something by both UTF-8 and GBK
- **THEN** what is handed out is still the UTF-16 Chinese sentence
- **AND** mojibake is not returned just because "UTF-8 can decode it too"

### Requirement: without a BOM, try UTF-8 first and fall back to GBK
UTF-8 is the strict criterion of "if it decodes, it must be human-readable": a replacement character means it failed,
and only then does GBK get its turn. Most TXT files downloaded in China are GBK.

#### Scenario: TD-004 plain UTF-8 Chinese decodes directly
- **WHEN** decoding a Chinese chunk with no BOM that is itself valid UTF-8
- **THEN** the original text comes back, without a replacement character

#### Scenario: TD-005 the UTF-8 BOM is stripped
- **WHEN** decoding a UTF-8 text chunk that starts with `EF BB BF`
- **THEN** the first character of the body is the first character of the sentence — no invisible BOM character left at the start

#### Scenario: TD-006 GBK Chinese is recognized through the fallback
- **WHEN** decoding a GBK Chinese chunk with no BOM (strict UTF-8 would produce replacement characters)
- **THEN** the result is that Chinese sentence (中文), not the UTF-8 result littered with replacement characters

### Requirement: when neither decoding works, hand back something viewable instead of throwing
Users may hold truncated or mixed-encoding files; the UI should not freeze over them.

#### Scenario: TD-007 when neither UTF-8 nor GBK decodes, a result with replacement characters is returned
- **WHEN** decoding a byte chunk that matches neither encoding
- **THEN** a string comes back rather than an exception, with replacement characters at the positions that failed
- **AND** length and order still follow the original bytes, so the caller can display whatever remains
