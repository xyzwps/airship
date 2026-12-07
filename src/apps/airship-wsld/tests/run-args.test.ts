import { describe, expect, it } from 'vitest'
import {
  describeRunIssue,
  emptyRunSpec,
  quote,
  recordRunHistory,
  runArgs,
  runCommand,
  tokenize,
  tryParseRun,
  validateRunSpec,
  type LabelRow,
  type PortRow,
  type RunSpec
} from '../run'

/**
 * Pure logic of the wslc run page (node environment, no UI): assembly, validation, tokenizing/quoting, and read-back.
 *
 * Every judgment here comes from the original wslc-desktop project's measurements against wslc 3.0.x
 * (docs/notes/run-command.md); these tests re-pin that measurement table in another form:
 * constant order, one command from one source, show → read back → show again stays byte-identical.
 */

const port = (patch: Partial<PortRow> = {}): PortRow => ({
  hostIp: '',
  hostPort: '',
  containerPort: '',
  protocol: 'tcp',
  ...patch
})

const label = (key: string, value: string): LabelRow => ({ key, value })

/** A full form with at least one valued row per option family — the order sample and the one-source assertions consume it */
function fullSpec(): RunSpec {
  return {
    ...emptyRunSpec(),
    image: 'nginx:1.27',
    detach: true,
    interactive: true,
    tty: true,
    rm: true,
    publishAll: true,
    pullPolicy: 'always',
    name: 'web',
    hostname: 'myhost',
    network: 'host',
    cpus: '2',
    memory: '512m',
    shmSize: '64m',
    workdir: '/app',
    user: '1000:1000',
    envFile: '.env',
    entrypoint: 'sh',
    healthCmd: 'curl -f localhost',
    healthInterval: '30s',
    healthTimeout: '5s',
    healthRetries: '3',
    healthStartPeriod: '10s',
    extraArgs: '--gpus all',
    command: 'sleep',
    arguments: 'infinity',
    envVars: [
      { key: 'KEY', value: 'val' },
      { key: 'EMPTY', value: '' }
    ],
    labels: [label('app', 'web')],
    ports: [port({ hostPort: '8080', containerPort: '80' }), port({ hostIp: '127.0.0.1', hostPort: '53', containerPort: '53', protocol: 'udp' })],
    tmpfsPaths: [{ path: '/tmp' }],
    volumes: [{ source: 'C:\\data', target: '/app', readOnly: true }]
  }
}

describe('Assembly (RB-004 RB-005 RB-006 RB-007 RB-050)', () => {
  it('RB-005 the fixed order checked against one full form, segment for segment', () => {
    expect(runArgs(fullSpec())).toEqual([
      'run', '-d', '-i', '-t', '--rm', '-P',
      '--pull', 'always', '--name', 'web', '-h', 'myhost',
      '--network', 'host', '--cpus', '2', '-m', '512m', '--shm-size', '64m',
      '-w', '/app', '-u', '1000:1000',
      '-e', 'KEY=val', '-e', 'EMPTY=', '--env-file', '.env',
      '-l', 'app=web',
      '-p', '8080:80', '-p', '127.0.0.1:53:53/udp',
      '--entrypoint', 'sh', '--tmpfs', '/tmp', '-v', 'C:\\data:/app:ro',
      '--health-cmd', 'curl -f localhost', '--health-interval', '30s',
      '--health-timeout', '5s', '--health-retries', '3', '--health-start-period', '10s',
      '--gpus', 'all',
      'nginx:1.27', 'sleep', 'infinity'
    ])
  })

  it('RB-005 the booklet sample verbatim: one command with port/mount/extra args', () => {
    const spec: RunSpec = {
      ...emptyRunSpec(),
      rm: true,
      pullPolicy: 'always',
      name: 'web',
      workdir: '/srv',
      user: '1000:1000',
      envVars: [{ key: 'TZ', value: 'Asia/Shanghai' }],
      ports: [port({ hostPort: '18080', containerPort: '80', protocol: 'udp' })],
      volumes: [{ source: 'data', target: '/app', readOnly: true }],
      extraArgs: '--dns 8.8.8.8',
      image: 'docker.1ms.run/library/nginx',
      command: 'nginx'
    }
    expect(runCommand(spec)).toBe(
      'wslc run -d --rm --pull always --name web -w /srv -u 1000:1000 ' +
        '-e TZ=Asia/Shanghai -p 18080:80/udp -v data:/app:ro --dns 8.8.8.8 ' +
        'docker.1ms.run/library/nginx nginx'
    )
  })

  it('RB-006 RB-007 blank value fields emit no options; a fully blank row counts as nonexistent', () => {
    const spec: RunSpec = {
      ...emptyRunSpec(),
      detach: false,
      image: 'x',
      name: '  ',
      ports: [port()],
      volumes: [{ source: '', target: '', readOnly: false }],
      envVars: [{ key: '', value: '' }],
      labels: [{ key: '', value: '' }],
      tmpfsPaths: [{ path: '' }]
    }
    expect(runArgs(spec)).toEqual(['run', 'x'])
  })

  it('RB-004 filling order does not change the command (assembly reads state, not sequence)', () => {
    const a = fullSpec()
    const b = fullSpec()
    b.image = 'nginx:1.27'
    b.ports = [...b.ports]
    expect(runArgs(a)).toEqual(runArgs(b))
  })

  it('RB-050 long-tail options pass through verbatim, unvalidated', () => {
    const spec: RunSpec = { ...emptyRunSpec(), image: 'x', extraArgs: '--mount a --ip 1.2.3.4 --cidfile ""' }
    expect(validateRunSpec(spec)).toEqual([])
    expect(runArgs(spec)).toEqual(['run', '-d', '--mount', 'a', '--ip', '1.2.3.4', '--cidfile', '', 'x'])
  })
})

describe('One source and tokenizing/quoting (RB-003 tokenize/quote)', () => {
  it('RB-003 tokenizing the on-screen command matches the arguments handed to wslc segment for segment', () => {
    const spec = fullSpec()
    expect(tokenize(runCommand(spec))).toEqual(['wslc', ...runArgs(spec)])
  })

  it('tokenize handles quotes, backslashes, and single-quoted segments', () => {
    expect(tokenize('a  b\tc')).toEqual(['a', 'b', 'c'])
    expect(tokenize('"hello world" x')).toEqual(['hello world', 'x'])
    expect(tokenize('C:\\data\\')).toEqual(['C:\\data\\'])
    expect(tokenize('"a\\b"')).toEqual(['a\\b'])
    expect(tokenize("'a b' c")).toEqual(['a b', 'c'])
    expect(tokenize('"say \\"hi\\""')).toEqual(['say "hi"'])
    expect(tokenize('')).toEqual([])
  })

  it('quote wraps in quotes only when needed', () => {
    expect(quote('plain')).toBe('plain')
    expect(quote('C:\\data:/app:ro')).toBe('C:\\data:/app:ro')
    expect(quote('a b')).toBe('"a b"')
    expect(quote('a;b')).toBe('"a;b"')
    expect(quote('x&y')).toBe('"x&y"')
    expect(quote('')).toBe('""')
  })

  it('quote is tokenize\'s inverse: odd values escape then tokenize back to the original', () => {
    for (const token of ['plain', 'a b', 'C:\\data\\', 'say "hi"', 'a;b&c|d(<x>)^$`', "it's", '']) {
      expect(tokenize(quote(token))).toEqual([token])
    }
  })
})

describe('Validation (RB-008 RB-009 RB-011~RB-019)', () => {
  const codes = (spec: RunSpec) => validateRunSpec(spec).map((i) => `${i.code}@${i.row ?? '-'}`)

  it('RB-008 a fully empty form has exactly one problem: the image is missing', () => {
    const issues = validateRunSpec(emptyRunSpec())
    expect(issues).toHaveLength(1)
    expect(issues[0]!.code).toBe('image-missing')
    expect(describeRunIssue(issues[0]!)).toBe('Image must not be empty — at least one image is required.')
  })

  it('RB-009 RB-011 RB-012 RB-013 port problems listed at once, each with row number and original value', () => {
    const spec: RunSpec = {
      ...emptyRunSpec(),
      image: 'x',
      ports: [
        port({ hostPort: '8080' }), // 1: container port missing
        port({ containerPort: 'abc' }), // 2: not a port
        port({ hostPort: '70000', containerPort: '80' }), // 3: out of range
        port({ hostPort: '8000-8010', containerPort: '80' }), // 4: one range, one single port
        port({ hostPort: '9000-9010', containerPort: '8000-8010' }), // 5: equal-length ranges, legal
        port({ containerPort: '80', protocol: 'sctp' }) // 6: protocol unrecognized
      ]
    }
    expect(codes(spec)).toEqual(['port-container@1', 'port-number@2', 'port-number@3', 'port-range@4', 'port-protocol@6'])
    const issues = validateRunSpec(spec)
    expect(issues[1]!.value).toBe('abc')
    expect(issues[2]!.value).toBe('70000')
    expect(describeRunIssue(issues[1]!)).toBe('Port row 2: abc does not look like a port (use 8080 or 8000-8010).')
  })

  it('RB-012 single ports and legal ranges both pass', () => {
    const spec: RunSpec = {
      ...emptyRunSpec(),
      image: 'x',
      ports: [
        port({ hostPort: '8080', containerPort: '80' }),
        port({ hostPort: '8000-8010', containerPort: '8000-8010' }),
        port({ hostPort: '1', containerPort: '65535' })
      ]
    }
    expect(validateRunSpec(spec)).toEqual([])
  })

  it('RB-011 0 and reversed ranges both fail the port shape', () => {
    const spec: RunSpec = {
      ...emptyRunSpec(),
      image: 'x',
      ports: [port({ containerPort: '0' }), port({ containerPort: '90-80' })]
    }
    const issues = validateRunSpec(spec)
    expect(issues).toHaveLength(2)
    expect(issues.every((i) => i.code === 'port-number')).toBe(true)
  })

  it('RB-014 RB-015 RB-016 RB-017 mount/tmpfs/env/label each report their own rows', () => {
    const spec: RunSpec = {
      ...emptyRunSpec(),
      image: 'x',
      volumes: [
        { source: '', target: '/app', readOnly: false },
        { source: 'data', target: 'app', readOnly: false }
      ],
      tmpfsPaths: [{ path: 'tmp' }],
      envVars: [
        { key: '', value: 'orphan' },
        { key: 'A=B', value: '' }
      ],
      labels: [label('k=v', '')]
    }
    expect(codes(spec)).toEqual([
      'volume-source@1',
      'volume-target@2',
      'tmpfs-path@1',
      'env-key@1',
      'env-key@2',
      'label-key@1'
    ])
  })

  it('RB-018 RB-019 retries want a non-negative integer, CPU count wants a positive number', () => {
    const base: RunSpec = { ...emptyRunSpec(), image: 'x' }
    expect(codes({ ...base, healthRetries: '3.5' })).toEqual(['health-retries@-'])
    expect(codes({ ...base, healthRetries: 'abc' })).toEqual(['health-retries@-'])
    expect(codes({ ...base, healthRetries: '-1' })).toEqual(['health-retries@-'])
    expect(describeRunIssue(validateRunSpec({ ...base, healthRetries: '3.5' })[0]!)).toBe(
      'Health check retries must be an integer.'
    )
    expect(codes({ ...base, cpus: 'abc' })).toEqual(['cpus@-'])
    expect(codes({ ...base, cpus: '0' })).toEqual(['cpus@-'])
    expect(codes({ ...base, cpus: '-2.5' })).toEqual(['cpus@-'])
    expect(describeRunIssue(validateRunSpec({ ...base, cpus: '0' })[0]!)).toBe('CPU count must be a number, e.g. 0.5, 1, 2.5.')
    expect(validateRunSpec({ ...base, healthRetries: '0', cpus: '0.5' })).toEqual([])
  })
})

describe('Read-back (RB-028 RB-029 RB-031 RB-032 RB-033 RB-034)', () => {
  it('RB-028 all four prefix spellings are recognized', () => {
    for (const line of [
      'wslc run -d nginx',
      'wslc.exe run -d nginx',
      'C:\\tools\\wslc.exe run -d nginx',
      'c:\\Tools\\WSLC.EXE container run -d nginx'
    ]) {
      const parsed = tryParseRun(line)
      expect(parsed, line).not.toBeNull()
      expect(parsed!.image).toBe('nginx')
      expect(parsed!.detach).toBe(true)
    }
  })

  it('RB-029 anything that is not wslc run is refused', () => {
    for (const line of ['', '   ', 'docker run nginx', 'wslc', 'wslc ps -a']) {
      expect(tryParseRun(line), line).toBeNull()
    }
  })

  it('RB-031 RB-033 ports/mounts/env/pull policy land in their own boxes; drive letters and spaced values read back', () => {
    const parsed = tryParseRun(
      'wslc run -d --name web -p 8080:80/udp -p 127.0.0.1:53:53 -v C:\\data:/app:ro -e MODE=fast --pull never nginx'
    )
    expect(parsed).not.toBeNull()
    expect(parsed!.name).toBe('web')
    expect(parsed!.pullPolicy).toBe('never')
    expect(parsed!.ports).toHaveLength(2)
    expect(parsed!.ports[0]!.protocol).toBe('udp')
    expect(parsed!.ports[0]!.hostPort).toBe('8080')
    expect(parsed!.ports[0]!.containerPort).toBe('80')
    expect(parsed!.ports[1]!.hostIp).toBe('127.0.0.1')
    expect(parsed!.ports[1]!.protocol).toBe('tcp')
    expect(parsed!.volumes).toEqual([{ source: 'C:\\data', target: '/app', readOnly: true }])
    expect(parsed!.envVars).toEqual([{ key: 'MODE', value: 'fast' }])

    const spaced = tryParseRun('wslc run -e "A=b c" nginx')
    expect(spaced!.envVars).toEqual([{ key: 'A', value: 'b c' }])
  })

  it('RB-032 unrecognized options move into extra args together with their values', () => {
    const odd = tryParseRun('wslc run --pull if-not-present nginx')
    expect(odd!.pullPolicy).toBe('')
    expect(odd!.extraArgs).toBe('--pull if-not-present')
    expect(runCommand(odd)).toContain('--pull if-not-present')

    const long = tryParseRun('wslc run --gpus all --dns 8.8.8.8 --ulimit nofile=1024:2048 nginx')
    expect(long!.image).toBe('nginx')
    expect(long!.extraArgs).toBe('--gpus all --dns 8.8.8.8 --ulimit nofile=1024:2048')
  })

  it('RB-034 show → read back → show again yields the same result', () => {
    const display = runCommand(fullSpec())
    const parsed = tryParseRun(display)
    expect(parsed).not.toBeNull()
    expect(runCommand(parsed!)).toBe(display)
  })
})

describe('History recording half (RB-043 RB-044)', () => {
  it('RB-043 newest first; a repeated identical command is recorded once', () => {
    let list = recordRunHistory([], 'wslc run a', 1)
    list = recordRunHistory(list, 'wslc run b', 2)
    list = recordRunHistory(list, 'wslc run b', 3)
    expect(list.map((e) => e.command)).toEqual(['wslc run b', 'wslc run a'])
  })

  it('RB-044 past 100 entries the oldest is pushed out', () => {
    let list = recordRunHistory([], 'wslc run b', 1)
    for (let i = 0; i < 120; i++) list = recordRunHistory(list, `wslc run #${i}`, i + 1000)
    expect(list).toHaveLength(100)
    expect(list[0]!.command).toBe('wslc run #119')
    expect(list.some((e) => e.command === 'wslc run b')).toBe(false)
    expect(/^\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(list[0]!.timeText)).toBe(true)
  })
})
