# airship-ffmpeg

## Purpose
vcp — the FFmpeg orchestration console: open a media file, pick the streams to keep, tick the processing
chain, review the command line about to run, and push jobs into a serial queue. This booklet pins what the
UI reads out, the shape of the command line sent to ffmpeg, and what the queue column reads out.
Windows and theming belong to runtime (`src/runtime/specs/`) and are not repeated here.

> The real-media / real-encoding tier (`just e2e`) needs a local ffmpeg and the fixtures; it is skipped by
> default; measured numbers live in [architecture](../../../../docs/architecture.md) §3.1.

### Requirement: Opening a file asks ffmpeg one question, and the answer is read in the top bar
Probing and transcoding only go through the single ffmpeg the app's backend found (discovery routes and
wire rules: [architecture](../../../../docs/architecture.md) §6.2).

#### Scenario: VC-001 Probing asks ffmpeg one question: -hide_banner -i <file>
- **WHEN** the user clicks "Open video" and picks a media file
- **THEN** it runs the one ffmpeg found on this machine, with exactly three arguments: `-hide_banner`, `-i`, and the picked file's path
- **AND** the probe step writes no output file

#### Scenario: VC-002 The top bar reads out duration, format, bitrate, size and stream count
- **WHEN** a 4K `4k_demo.mkv` is opened
- **THEN** the top bar shows the file name `4k_demo.mkv`, plus「00:01:40.00」「matroska」「5000 kb/s」「2.0 MB」「6 streams」
- **AND** the「No video opened yet」line is gone

#### Scenario: VC-008 The stream list recognizes cover streams and bitmap subtitles
- **WHEN** a file with a cover image and a Blu-ray bitmap subtitle track is opened
- **THEN** the video group reads「v:0 hevc 3840x2160 25fps」, and the cover entry carries the「(cover)」tag
- **AND** in the subtitle group the bitmap track carries the「(bitmap)」tag while text tracks do not

#### Scenario: VC-051 After opening a video the output path lands automatically in the source directory
- **WHEN** `T:/media/4k_demo.mkv` is opened
- **THEN** the「Output to」field already reads `T:/media/4k_demo.mp4` (same directory, same stem, extension following the container)

#### Scenario: VC-052 What the UI says when no video has been opened
- **WHEN** vcp has just started and no file has been picked
- **THEN** the top bar reads「No video opened yet」, and the stream area reads「After opening a video, pick video / audio / subtitle tracks here.」
- **AND**「Batch apply」and「Submit job」are both unclickable, and the right column reads「Queue empty」and「The queue is empty.」

#### Scenario: VC-069 With ffmpeg unavailable: the top-bar chip and the reason from forcing an open
- **WHEN** this machine has no usable ffmpeg and the user clicks「Open video」
- **THEN** the top-bar chip reads「ffmpeg unavailable」, and after the click the error bar reads verbatim「ffmpeg not found」
- **AND** no runtime-internal wording like `Error invoking remote method` appears anywhere in the UI

### Requirement: Which streams to keep decides the -map / -vn / -an in the command
The command uses relative indexes within each stream type (`0:v:0`, `0:a:1`), not ffmpeg's global stream numbers.

#### Scenario: VC-009 No picture means -vn, no sound means -an
- **WHEN** the video choice is「No video」and no audio track is ticked
- **THEN** the command contains `-vn` and `-an`, and not a single `-map`
- **AND** dropping only the audio while keeping the picture yields `-map` plus `-an`, with no `-vn`

#### Scenario: VC-010 The number of kept audio tracks decides how many -map 0:a there are
- **WHEN** the picture is kept and two audio tracks are ticked
- **THEN** the command has three `-map` in total, the audio pair written as `0:a:0` and `0:a:1`

#### Scenario: VC-011 An embedded soft subtitle maps by the relative index within its type
- **WHEN** an embedded text subtitle is ticked and the subtitle mode stays soft
- **THEN** the command contains `-map 0:s:0`

#### Scenario: VC-012 External subtitles are numbered by the order their -i appears; map uses that input index
- **WHEN** two external srt files are attached and only the second is ticked
- **THEN** the command has three `-i` in total: the source file first, the two external files after it in order
- **AND** the picked one is written `-map 2:s:0`, never `1:s:0`

#### Scenario: VC-013 A bitmap subtitle in mkv can only be copied verbatim
- **WHEN** a Blu-ray bitmap subtitle is kept, the container is mkv, and the mode is soft
- **THEN** the subtitle codec is `-c:s copy`
- **AND** when bitmap and text tracks share one command they are specified per track: `-c:s:0 copy`, `-c:s:1 srt`

### Requirement: The processing chain only writes switched-on filters into the command
The order and the ffmpeg filter syntax are the external contract: scale, pad, eq, drawtext, fps.

#### Scenario: VC-014 Only switched-on filters enter -vf, in the order scale, pad, color, watermark, fps
- **WHEN** scaling is on (landing on 1080p), then color and fps 30 are switched on
- **THEN** the command reads verbatim `-vf scale=-2:1080,eq=brightness=0:contrast=1:saturation=1,fps=fps=30`
- **AND** with no toggle on, there is no `-vf` in the command at all

#### Scenario: VC-015 Fast seek puts -ss before the input, slow seek after it; -to is always after the input
- **WHEN** the trim is 00:01:00 → 00:02:30 with「Fast seek」ticked
- **THEN** `-ss` appears before the first `-i`, and `-to` appears after the `-i`
- **AND** unchecking「Fast seek」moves `-ss` after the `-i`, and it still appears exactly once in the whole command

#### Scenario: VC-016 Filter paths: forward slashes, escaped colon, wrapped in single quotes
- **WHEN** a filter argument carries a Windows path (`T:\字幕\第一份.srt`, `C:/Windows/Fonts/msyh.ttc`)
- **THEN** it is written `'T\:/字幕/第一份.srt'` and `'C\:/Windows/Fonts/msyh.ttc'` (backslashes → forward slashes, backslash before the colon, the whole path in single quotes)
- **AND** burning an external subtitle with a space in its name, the command reads `subtitles=filename='C\:/字幕 第一.srt'`

#### Scenario: VC-017 Watermark default font and the four corner positions
- **WHEN** the text watermark is on, its text is「我的水印」, and the position is「Top right」
- **THEN** the filter contains `drawtext=text='我的水印'`, and the font is verbatim `'C\:/Windows/Fonts/msyh.ttc'`
- **AND** the position segment reads `x=w-tw-24:y=24`

#### Scenario: VC-018 Volume and loudness chain into two filters, but no -af when no audio is kept
- **WHEN** the volume multiplier is 2 and loudness normalization is also on
- **THEN** the command reads `-af volume=2,loudnorm=I=-16:TP=-1.5:LDI=11`
- **AND** after dropping all audio, `-af` no longer appears

#### Scenario: VC-082 A row whose toggle is off keeps only the switch; trailing controls do not appear
- **WHEN** all eight processing-chain rows are off, then the「Pad」toggle is switched on
- **THEN** while off the chain holds not one input field, and captions like「Fast seek」and「×」do not appear either
- **AND** after opening Pad its two width/height fields appear, and closing it again retracts them

### Requirement: Scaling has exactly two levels: 1080p and 2160p; levels above the source are not selectable
No hand-typed width/height. The toggle has the same shape as the other seven rows; the levels are two side-by-side keys, the chosen one lit.

#### Scenario: VC-083 Scale has a toggle: the two level keys appear only once on; pick a level and the chosen one lights up
- **WHEN** the row is inspected with scale off, then scale is switched on, then 2160p is clicked, then scale is switched off
- **THEN** while off the row holds only the toggle; after switching on, the `1080p` and `2160p` keys appear, landing on 1080p, and the command gains `-vf scale=-2:1080`
- **AND** after clicking 2160p the lit key is 2160p and the command becomes `-vf scale=-2:2160`; switching off removes both keys and the whole `scale=`

#### Scenario: VC-084 Both levels above the source: the toggle greys itself out and reads the reason; one level above: only that level greys
- **WHEN** an 854×480 video is opened; then a 1920×1080 video is opened with scaling switched on
- **THEN** on the 480 source the scale toggle is disabled, hover reads「Source height 480: both 1080p and 2160p would upscale, not selectable」, and the level keys do not appear at all
- **AND** on the 1080 source only `2160p` is greyed, reading「2160p exceeds source height 1080; that is upscaling, not selectable」; switching to this source while 2160p is selected drops the level to 1080p on its own, and the output name follows to `小片_1080p.mp4`

### Requirement: Encoder, container and the default output name each have their own conditions
`-crf` / `-cq` hang off the codec; the output-name rule is the part users recognize.

#### Scenario: VC-019 nvenc uses -cq, x264-style codecs use -crf, straight copy gets neither
- **WHEN** quality is 23 and the codec is `libx264`, `hevc_nvenc`, and `copy` respectively
- **THEN** `libx264` gets `-crf 23` with no `-cq`; `hevc_nvenc` gets `-cq 23` with no `-crf`
- **AND** with `copy` chosen, none of `-crf`, `-cq`, `-preset` appears

#### Scenario: VC-020 Pixel format and faststart each have their own conditions
- **WHEN** the container is mp4 and the picture is re-encoded
- **THEN** the command contains `-pix_fmt` and `-movflags`
- **AND** switching the picture to straight copy leaves both out; switching the container to mkv drops `-movflags`; keeping no picture drops `-pix_fmt`

#### Scenario: VC-021 Audio bitrate only when re-encoding audio; extra args sit before the output path, which is always last
- **WHEN** the extra-arguments field holds `-max_muxing_queue_size 1024`
- **THEN** with audio re-encoded the command has `-b:a 192k`; with audio set to copy there is no `-b:a`
- **AND** the extra arguments enter the command verbatim, and the last argument is the output path (with that field empty, the last one is `out.mp4`)

#### Scenario: VC-022 Command-line display: arguments with spaces or quotes get double quotes; inner quotes are escaped
- **WHEN** the「Command」row on the UI is read
- **THEN** a path with a space is written `ffmpeg -i "T:/a b.mp4"`, and arguments that need no quoting are space-joined: `ffmpeg -y -an`
- **AND** inner double quotes are escaped to `\"` (`drawtext=text='说"唱"'` reads out as `"drawtext=text='说\"唱\"'"`)

#### Scenario: VC-023 The level inside the output name: `_1080p` or `_2160p` when on, that segment absent when off
- **WHEN** scaling is on with 1080p and 2160p respectively, then switched off
- **THEN** the default output names are `片源_1080p.mp4`, `片源_2160p.mp4`, `片源.mp4`

#### Scenario: VC-074 The output name follows the configuration: the scale segment grows and retracts on its own, the extension always follows the container
- **WHEN** `T:/media/4k_demo.mkv` (source 3840×2160) is opened, scaling switched on (landing on 1080p), then moved to 2160p, then switched off, then the container changed to mkv
- **THEN** the「Output to」field reads in order `T:/media/4k_demo_1080p.mp4`, `T:/media/4k_demo_2160p.mp4`, `T:/media/4k_demo.mp4`, `T:/media/4k_demo.mkv`
- **AND** after a hand-typed name the stem is never overwritten again, but a container swap still swaps the extension: `我起的名字.mp4` becomes `我起的名字.mkv` on switching to mkv

#### Scenario: VC-085 Every codec option (video and audio) is followed by its "how to choose" segment
- **WHEN** the「Video codec」or「Audio」dropdown is expanded and one option picked
- **THEN** every option spells out its trade-off, e.g. `libx264 · CPU encoding, best compatibility`, `copy · Copies the stream without re-encoding; no video processing takes effect`, `aac · Best compatibility; web and phones all accept it`
- **AND** the selected option also reads that segment inside the box; these wordings exist exactly once, in `help.ts`

### Requirement: The checks area names each problem, with a one-click fix where one exists
Each note is one full sentence; error blocks the run, warn and info only remind (basis: [architecture](../../../../docs/architecture.md) §11).

#### Scenario: VC-025 With no video opened, that one sentence is all it reads
- **WHEN** the checks area is inspected before opening anything
- **THEN** there is only「No video has been opened yet.」, and not a single other line

#### Scenario: VC-026 No output path given
- **WHEN** the「Output to」field is cleared
- **THEN** the checks area reads「No output path given.」

#### Scenario: VC-027 Not a single stream kept
- **WHEN** the video choice is「No video」and no audio track is ticked
- **THEN** the checks area reads「No stream is kept; the output would be an empty file.」

#### Scenario: VC-028 Audio set to copy while volume is on: an error plus "Use aac"
- **WHEN** the audio codec is set to copy and the volume is switched on
- **THEN** the checks area reads「Volume/loudness filters require re-encoding the audio; the audio is currently set to copy.」with a「Use aac」button beside it
- **AND** pressing that button makes the note disappear

#### Scenario: VC-029 Volume plus loudness is only a reminder; it does not block the run
- **WHEN** the volume and loudness normalization are both on
- **THEN** the checks area reads「Volume and loudness normalization are both on; normalization will override the manual multiplier.」
- **AND** this note has no one-click fix button

#### Scenario: VC-030 An end time that is not after the start time errors out; equal counts too
- **WHEN** the trim reads 00:02:00 → 00:01:30, or 00:02:00 → 00:02:00
- **THEN** the checks area reads「End time is earlier than the start time.」
- **AND** changing the end time to 00:02:01 makes the note disappear

#### Scenario: VC-031 Output already exists: the size is read out, and "Save under a new name" renames it in one click
- **WHEN** a 5.0 MB file already lies at the output path
- **THEN** the checks area reads「Output file already exists (5.0 MB); running will overwrite it directly.」with a「Save under a new name」button beside it
- **AND** when nothing exists at that path, this note does not appear

#### Scenario: VC-032 Output same as the source (differing case or slashes still count)
- **WHEN** the output is `t:\media\片源.mp4` while the source is `T:/media/片源.mp4`
- **THEN** the checks area reads「Output path is the same as the source file; it would destroy the source.」

#### Scenario: VC-075 Hand-typed extension clashes with the container: it spells out which product you get, with a one-click fix
- **WHEN** the container is mp4 while「Output to」reads `T:/media/片源.avi`
- **THEN** the checks area reads「Output name ends in .avi but the container is mp4: ffmpeg picks the container by extension, so the product will be .avi.」with a「Change to .mp4」button beside it
- **AND** after pressing it the field reads `T:/media/片源.mp4` and the note is gone

### Requirement: Subtitles vs containers — the checks area says it up front
Bitmap subtitles are neither convertible nor burnable; that is a hard ffmpeg limit, and the UI reads it out in advance.

#### Scenario: VC-038 Text soft subs in mp4 are only a reminder, with a one-click switch to mkv
- **WHEN** a text soft subtitle is kept while the container is still mp4
- **THEN** the checks area reads the mov_text reminder「MP4 soft subtitles use mov_text; some TVs/boxes do not accept it; mkv is the safe choice.」with a「Switch to mkv」button
- **AND** this note is not an error: the「cannot hold it」bitmap error is nowhere to read

#### Scenario: VC-039 Burning embedded subtitles extracts a temp file first — this note is written for the user
- **WHEN** an embedded text subtitle is selected and the subtitle mode switched to「Burn into video」
- **THEN** the checks area reads the explanation containing「extracted to a temp srt first」

#### Scenario: VC-040 A 4K source with scaling off: a reminder that CPU encoding will be slow
- **WHEN** the source is 3840×2160, the scale toggle is off, and the picture is re-encoded
- **THEN** the checks area reads「Source is 4K and scaling is off; CPU encoding will be very slow.」with a「Downscale to 1080p」button
- **AND** after switching scaling on the note disappears

#### Scenario: VC-041 With no issue at all, no notes are produced
- **WHEN** the source is 1080p, the output is a brand-new name that does not exist, no subtitle is selected, and no chain toggle is on
- **THEN** the checks area produces not a single note

### Requirement: Every job's state and progress in the queue is readable
The status wording and progress math are user-perceivable; ffmpeg streams key=value lines to stdout via `-progress pipe:1`.

#### Scenario: VC-042 Each of the six states reads its own phrase
- **WHEN** the queue holds, respectively, a just-submitted, a started (42%), a finished (5.0 MB written), a crashed, a stopped, and a cancelled job
- **THEN** the status column reads in order「Queued」「Starting」「Running 42%」「Done 5.0 MB」「Failed」「Stopped」「Cancelled」

#### Scenario: VC-043 The running row reads the speed factor, the time left and the time elapsed
- **WHEN** a job is at 50%, speed 2.50x, running for 10 seconds
- **THEN** the second line reads「2.50x」「about 0:10 left」and「10 s elapsed」
- **AND** right after the start (1%), when the remainder cannot be estimated, it reads only「1 s elapsed」

#### Scenario: VC-044 The failed row reads the last error line; with no error text at all it reads "Failed"
- **WHEN** a job's error output is multi-line text
- **THEN** the second line reads the last non-empty line: `error: 输出写不进去`
- **AND** when the error text is all blank lines it reads「Failed」; a queued job instead reads verbatim the note written at submit time (e.g.「Output name clashed, renamed to 片源_2.mp4」)

#### Scenario: VC-055 Progress derives from out_time, capped at 99.5; only progress=end counts as done
- **WHEN** a 100-second job reports `out_time=00:00:50.000000`, then `speed=3.20x`, then `out_time=00:05:00.000000`
- **THEN** the percentage is first 50, the speed reads「3.20x」, and past the source duration it pins at 99.5 without overshooting
- **AND** time-unrelated lines like `frame=123` do not move the percentage; only `progress=end` reaches 100
- **AND** `out_time=00:00:00.000000` does not count as progress; the percentage stays as it was

### Requirement: Submit and batch: freezing the UI configuration into a job
One snapshot, taken once; later UI edits never affect the submitted job, and name clashes yield automatically (basis: [architecture](../../../../docs/architecture.md) §7.5).

#### Scenario: VC-056 Submitting with no video opened says exactly this
- **WHEN** a submit is attempted before anything was opened
- **THEN** it yields「No video opened yet.」, and the queue gains no job

#### Scenario: VC-057 Submitting before the subtitle is extracted asks to wait a moment
- **WHEN** an embedded subtitle is selected to burn but its temp srt has not been extracted yet
- **THEN** it yields「Subtitles have not been extracted yet; wait a moment before submitting.」, and this job does not enter the queue

#### Scenario: VC-058 An output name clashing with the queue renames; both the name and the note are written on the job
- **WHEN** the same configuration is submitted twice, both outputting to `T:/media/同名.mp4`
- **THEN** the second job's output becomes `T:/media/同名_2.mp4`, and its note reads「Output name clashed with one already queued, renamed to 同名_2.mp4」
- **AND** the last of its argument list follows the rename

#### Scenario: VC-059 Batch: video and audio are re-picked per target; an unmatched subtitle is written into the note
- **WHEN** a configuration carrying the「简体中文」subtitle is applied to a file that has only a 1080p picture, English audio, and no Chinese subtitle track
- **THEN** this job re-picks per target: video 0, audio 0, and no subtitle kept
- **AND** the note reads「No subtitle track matching "简体中文" was found; this file carries no subtitles」

#### Scenario: VC-060 A batch target without even a main video track writes this into the note
- **WHEN** the batch target has only one audio track
- **THEN** this job keeps no picture, and the note reads「No main video stream」

#### Scenario: VC-061 A clashing output queues up at _3; an unclaimed name stays put
- **WHEN** both `T:/a.mp4` and `T:/A_2.mp4` (differing only in case) are already in the queue
- **THEN** a new `T:/a.mp4` steps aside to `T:/a_3.mp4`
- **AND** the unclaimed `T:/b.mp4` is left untouched

### Requirement: Command, checks and one-click fixes all sit on one screen
The command row at the bottom is exactly the arguments about to run, and it follows every change (basis: [architecture](../../../../docs/architecture.md) §10).

#### Scenario: VC-062 The one-click fix is clickable in the UI: choosing copy for the picture changes the command after the fix
- **WHEN** scaling is on and the video codec is set to `copy`
- **THEN** the command contains `-c:v copy`, and the checks area reads the sentence containing `video codec cannot be "copy"`, with a「Use x264」button beside it
- **AND** pressing that button turns the command into `-c:v libx264`, and the note disappears from the checks area

#### Scenario: VC-063 The command row is exactly the arguments about to run, following every UI change
- **WHEN** `T:/media/4k_demo.mkv` is opened and the「Command」row is read
- **THEN** it reads `ffmpeg -y -i T:/media/4k_demo.mkv`, `-map 0:v:0`, ending with the output path
- **AND** switching scaling on makes this row gain `-vf scale=-2:1080` immediately

#### Scenario: VC-064 An error in the checks greys out Submit; restoring a keepable stream makes it clickable
- **WHEN** the video choice becomes「No video」and the only audio track is unticked
- **THEN** the checks area reads「No stream is kept; the output would be an empty file.」, and「Submit job」is unclickable
- **AND** re-ticking that audio makes「Submit job」clickable again

#### Scenario: VC-068 Copy command: the clipboard holds that row, and the button switches to "Copied"
- **WHEN**「Copy command」is pressed
- **THEN** the clipboard content is verbatim the command row shown on screen
- **AND** the button changes to read「Copied」

### Requirement: Once jobs run, the right-hand queue is readable
One job runs at a time, the next starts automatically when it finishes; Stop all and Clear finished each do their own thing (basis: [architecture](../../../../docs/architecture.md) §6.2 streaming jobs).

#### Scenario: VC-065 After submitting, #1 appears on the right, and the command line reaching the backend carries the progress pipe
- **WHEN**「Submit job」is pressed after a video was opened
- **THEN** the right column shows `#1` with the source file name `4k_demo.mkv`
- **AND** the arguments handed to the backend start with `-hide_banner -nostats -progress pipe:1`, and the last one is the output path

#### Scenario: VC-066 Running: the status and speed read out the chunk the backend pushed
- **WHEN** this job reports back `out_time=00:00:50.000000` and `speed=2.35x`
- **THEN** the status reads「Running 50%」, and the second line reads「2.35x」and the elapsed time
- **AND** this row carries a「Stop」button

#### Scenario: VC-067 Finished: the status reads "Done" plus the size actually written out
- **WHEN** the job reports its end and exits with code 0, and a real 2.0 MB file now sits at the output path
- **THEN** the status reads「Done 2.0 MB」, and the summary reads「Done 1」
- **AND** this row carries a「Remove」button

#### Scenario: VC-070 Crashed: the status reads "Failed", the second row reads the last error line
- **WHEN** the job's error output contains `[libx264] error: 写不进去` and it ends with exit code 1
- **THEN** the status reads「Failed」, and the second line reads「error: 写不进去」
- **AND** the summary reads「Failed 1」

#### Scenario: VC-071 Stop all: the running one reads "Stopped", the queued one "Cancelled"
- **WHEN**「Stop all」is pressed while two jobs exist (one running, one queued; summary「Running 1 · Queued 1」)
- **THEN** the running job's status reads「Stopped」, and the queued one reads「Cancelled」

#### Scenario: VC-072 Batch apply: two files each become one job; a clashing name renames itself and writes it into the note
- **WHEN**「Batch apply」is pressed with the current configuration and two files picked (one of whose outputs clashes with another job's)
- **THEN** the right column gets one `#1` and one `#2` each, and the clashing job's output is `4k_demo_2.mp4`
- **AND** its note reads「renamed to 4k_demo_2.mp4」

#### Scenario: VC-073 With two queued jobs the summary reads each count, and the running one is not swept away by "Clear finished"
- **WHEN**「Clear finished」is pressed while two jobs exist (one running, one queued)
- **THEN** the summary still reads「Running 1 · Queued 1」, and both rows stay in the right column
- **AND** after the running job exits with code 0, the summary reads「Running 1 · Done 1」— the queued one has automatically picked up

### Requirement: The ? beside each parameter spells out what it does and what it costs, shown only while hovering
The copy exists once per entry, two sentences only, in `help.ts`; the question mark and the card share one hit zone, and the card closes only after both sides are left (basis: [architecture](../../../../docs/architecture.md) §11).

#### Scenario: VC-076 Hovering ? shows the help card; both sentences are readable
- **WHEN** the pointer rests on the ? button beside「Scale」
- **THEN** the card reads the title「Scale」, plus the "what it does" line containing「pick one of two levels: 1080p or 2160p」and the "what it costs" line beginning「Stepping down requires re-encoding」

#### Scenario: VC-077 A pure icon button: the accessible name carries the parameter name, keyboard focus also shows the card
- **WHEN** the mouse stays away and Tab walks to the ? button beside「Quality / speed」
- **THEN** it announces「Help: Quality / speed」, and focusing it shows the card just the same

#### Scenario: VC-078 The three spots words cannot explain each carry a tiny animation; the rest are text only
- **WHEN** the ? buttons of「Quality / speed」, 「faststart」, 「yuv420p」and「Scale」are each hovered
- **THEN** the first three cards each contain the `.vcp__demo` segment (knob vs file size moving opposite ways, moov moving from tail to head, the chroma layer stretched 2x)
- **AND** the「Scale」card holds only the two sentences of text

#### Scenario: VC-079 A ? beside every parameter: the on-screen ? buttons and the copy table match one for one
- **WHEN** after opening a video all ? buttons on screen are counted and compared against the copy table in `help.ts`
- **THEN** neither side has one more or one less (stream picker 4, processing chain 8, output 8 — 20 in total), and every one of them shows a card on hover
- **AND** every card reads both the「What it does」and「What it costs」sentences, and the ones with animation are still exactly those three

#### Scenario: VC-080 The ? and the card are one hit zone: moving onto the card keeps it; leaving both closes it
- **WHEN** after hovering the ? shows the card, the pointer leaves the ? and lands on the card, resting there
- **THEN** the card stays in place, the same one, and its text can be selected with the mouse
- **AND** only after the pointer also leaves the card and the grace beat passes without catching the other side does the card close

#### Scenario: VC-081 The card's edge facing the ? carries a caret: it flips with the card, and still points at the ? when the card shifts
- **WHEN** the card shows with room below the ?, and again when the ? hugs the viewport's bottom edge with no room below
- **THEN** in the first case the card sits below the ? with its caret pointing up at it; in the second the card flips above the ? and the caret follows, pointing down
- **AND** when the viewport's left/right edge squeezes the card sideways off-center, the caret still lines up with the ? column instead of the card's center

### Requirement: The interface speaks English or Simplified Chinese from a switcher in the settings view, and the choice survives restarts
Every renderer sentence lives under both languages in the app's dictionary; sentences composed by the pure modules (checks, statuses, notes) are translated where they are displayed. Media metadata tags, the ffmpeg command line, subtitle content and the bundled backend's own error lines are never translated.

#### Scenario: VC-086 Choosing「简体中文」turns the main screen Chinese
- **WHEN** the settings view's language switcher is set to「简体中文」
- **THEN** the open button reads「打开视频」, the streams card reads「要保留的轨道」and the queue reads「队列里没有任何任务。」
- **AND** the checks card reads「还没有打开任何视频。」and the document's language attribute becomes zh-CN

#### Scenario: VC-087 Module-composed sentences already on screen repaint on the switch, with no further clicks
- **WHEN** with one running job (status「Running 0%」, summary「Running 1」) the language switches to「简体中文」
- **THEN** the same row's status reads「进行中 0%」and the summary reads「进行 1」, with neither English phrase left on screen

#### Scenario: VC-088 The help cards speak Chinese too, codec notes included
- **WHEN** after choosing「简体中文」the ? beside the「缩放」field is hovered, and the video codec dropdown is read
- **THEN** the card's title reads「缩放」and its「它做什么」line contains「1080p 或 2160p」
- **AND** the option reads `libx264 · CPU 编码，兼容性最好`

#### Scenario: VC-089 The language choice persists: a fresh launch starts in the chosen language
- **WHEN** after choosing「简体中文」the app is reopened with the same settings store
- **THEN** the settings entry `lang` reads `zh` and the first painted screen already reads「打开视频」

### Requirement: Settings live in the main window: the header「Settings」button opens a view holding language, theme and this app's version
The view needs no second window and no route; the row captions speak the language currently on screen, and so
do the three theme mode names, which come from the SDK's shared vocabulary (LA-009). One button returns to the
main screen.

#### Scenario: VC-090 The Settings button opens the view: language, theme and version lines, in both languages
- **WHEN** the header「Settings」is clicked, then the language is switched to「简体中文」
- **THEN** before the switch the view reads「Language」and「Theme」, its theme dropdown lists「Follow system」「Dark」「Light」, and a version line begins「Version」
- **AND** after the switch the same view reads「设置」「主题」「返回」and the version line begins「版本」, its theme dropdown listing「跟随系统」「深色」「浅色」

#### Scenario: VC-091 The version line reads this app's package manifest
- **WHEN** the settings view opens
- **THEN** the line reads `Version v`, where `v` is this app's `package.json` version field verbatim

#### Scenario: VC-092 Choosing「Dark」leaves the document dark and survives relaunch
- **WHEN** the theme dropdown is set to「Dark」, then the app is reopened with the same settings store
- **THEN** the document's theme attribute reads `dark` both times, on the relaunch without opening the settings view again
