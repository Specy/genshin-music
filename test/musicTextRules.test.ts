// The Contract's rules of typed text, as the App's copy of them reads them (src/lib/music/text.ts):
// the package's own tests (specy-services, packages/specy-client/test/music/text.test.ts, at the
// server's commit 9beb217), run against the copy, each schema of the Contract read through the
// copy's function for it. To be deleted with the copy, when the real client goes in.
import {describe, expect, it} from 'vite-plus/test'
import {
    descriptionFault,
    handleReserved,
    oneLineFault,
    ownNameFault,
    plainTextFault,
    shownLineFault,
    typedTextFault,
} from '../src/lib/music/text'
import {
    HANDLE_PATTERN,
    LIBRARY_SEARCH_MAX,
    PROFILE_DESCRIPTION_MAX,
    PROFILE_NAME_MAX,
    PUBLISHED_ARTIST_MAX,
    PUBLISHED_DESCRIPTION_MAX,
    PUBLISHED_TITLE_MAX,
    REPORT_NOTE_MAX,
} from '../src/lib/music/contract'
import {FOLDER_NAME_MAX} from '../src/lib/sync/service'

type Texts = Readonly<Record<string, string>>

const publishing = (text: Texts) =>
    shownLineFault(text.title ?? 'A song', PUBLISHED_TITLE_MAX) === null &&
    (text.artist === undefined || shownLineFault(text.artist, PUBLISHED_ARTIST_MAX) === null) &&
    (text.description === undefined || descriptionFault(text.description, PUBLISHED_DESCRIPTION_MAX) === null)
const again = publishing
const profile = (change: Texts) =>
    (change.name === undefined || ownNameFault(change.name, PROFILE_NAME_MAX) === null) &&
    (change.description === undefined || descriptionFault(change.description, PROFILE_DESCRIPTION_MAX) === null) &&
    (change.handle === undefined || HANDLE_PATTERN.test(change.handle.trim().toLowerCase()))
const FolderName = {safeParse: (text: string) => ({success: typedTextFault(text, FOLDER_NAME_MAX) === null})}
const LibraryQuery = {safeParse: (query: Texts) => ({success: oneLineFault(query.search ?? '', LIBRARY_SEARCH_MAX) === null})}
const ReportInput = {safeParse: (input: Texts) => ({success: plainTextFault(input.note ?? '', REPORT_NOTE_MAX) === null})}

describe('every text a person types', () => {
    const refused = [
        'Nice song \u{202E}3pm.suriv',
        'f\u{200B}u\u{200B}c\u{200B}k',
        'Admin\u{2066}\u{202E}',
        'a\u{200E}b',
        'a\u{061C}b',
        'soft\u{00AD}hyphen',
        'zero\u{200C}non-joiner',
        'word\u{2060}joiner',
        'b\u{FEFF}om',
        'hangul\u{3164}filler',
        'blank\u{2800}braille',
        'tab\u{0009}here',
        'bell\u{0007}',
        'line\u{2028}separator'
    ]

    it('has no control character, no character that changes the direction of text, and no invisible one', () => {
        for (const text of refused) {
            expect(publishing({ title: text }), text).toBe(false)
            expect(publishing({ artist: text }), text).toBe(false)
            expect(publishing({ description: text }), text).toBe(false)
            expect(again({ title: text }), text).toBe(false)
            expect(profile({ name: text }), text).toBe(false)
            expect(profile({ description: text }), text).toBe(false)
            expect(FolderName.safeParse(text).success, text).toBe(false)
            expect(LibraryQuery.safeParse({ game: 'sky', search: text }).success, text).toBe(false)
            expect(
                ReportInput.safeParse({ about: 'song', id: 'a'.repeat(16), reason: 'other', note: text }).success,
                text
            ).toBe(false)
        }
    })

    it('takes what people write in the twelve languages, emoji joined into one, and line breaks where a text may have them', () => {
        for (const text of [
            '千本桜',
            '千本櫻 (鋼琴版)',
            'きらきら星',
            '아리랑',
            'Für Elise',
            'Лунная соната',
            'Canción de cuna',
            'Çiftetelli',
            'Lagu daerah',
            'Family 👨\u{200D}👩\u{200D}👧 and ❤\u{FE0F}',
            'Rock’n’roll “live”'
        ]) {
            expect(publishing({ title: text }), text).toBe(true)
            expect(profile({ name: text }), text).toBe(true)
            expect(FolderName.safeParse(text).success, text).toBe(true)
        }
        expect(publishing({ description: 'Line one\nLine two' })).toBe(true)
        expect(profile({ description: '**Bold**, _italic_\n# A heading\n- a list\n> a quote' })).toBe(true)
        expect(publishing({ title: 'Line one\nLine two' })).toBe(false)
    })
})

describe("a profile's own name", () => {
    it('holds none of the words a handle may not take, however they are cased or spaced', () => {
        for (const name of [
            'Specy (Official Team)',
            'SPECY',
            's p e c y',
            'Sp3cy',
            'xXspecyXx',
            'Sky Music',
            'skymusic fan',
            'Genshin-Music',
            'The Moderator',
            'admin',
            'ADMlN',
            'Official account',
            'Staff',
            'Support desk',
            'Sky Music Team'
        ]) {
            expect(profile({ name }), name).toBe(false)
        }
        for (const name of ['Ayaka', 'Skyler', 'Sky Kid', 'Modest Mouse', 'Badminton fan', 'James', 'Unofficial fan']) {
            expect(profile({ name }), name).toBe(true)
        }
    })
})

describe('the second review of 1 December 2026, fault 7', () => {
    const ch = (n: number) => String.fromCodePoint(n)

    it("refuses a profile's own name written with letters of another script that look like Latin ones", () => {
        for (const name of [
            ch(0x0405) + ch(0x0440) + ch(0x0435) + ch(0x0441) + ch(0x0443) + ' ' + ch(0x0422) + 'eam',
            'Sp' + ch(0x0435) + 'cy Official',
            'Sky ' + ch(0x041c) + 'usic Staff',
            'Genshin Musi' + ch(0x0441) + ' Admin',
            ch(0xff33) + ch(0xff50) + ch(0xff45) + ch(0xff43) + ch(0xff59),
            'Sky rnusic',
            'The Tearn',
            'SPEC' + ch(0x04ae)
        ]) {
            expect(profile({ name }), name).toBe(false)
        }
        for (const name of ['Лунная соната', 'Маша', 'Россия', 'Дмитрий', 'Ayaka']) {
            expect(profile({ name }), name).toBe(true)
        }
    })

    it('refuses a handle that reads as one it may not take once letters that pass for others are read as them', () => {
        for (const handle of ['sky_rnusic', 'rnod_tearn', 'specy_tearn', 'adrnin', 'genshinrnusic', 'staff_tearn']) {
            expect(handleReserved(handle), handle).toBe(true)
        }
        for (const handle of ['learn_more', 'modern_art', 'rnb_fan', 'turnip']) {
            expect(handleReserved(handle), handle).toBe(false)
        }
    })

    it('refuses in a description an address under any top-level domain, with a dot written any common way, and a link definition however it is split', () => {
        for (const description of [
            'More at youtu.be/dQw4w9WgXcQ',
            'All my links: linktr.ee/someone',
            'Visit evil.lol for free gems',
            'Join my server: discord' + ch(0x00b7) + 'gg/abc',
            'Free gems at bit' + ch(0x3002) + 'ly/x',
            'free gems on t . me / scam',
            'see evil(.)lol',
            'see evil[.]lol',
            'see evil(dot)lol',
            'see evil[dot]lol',
            'see EVIL' + ch(0xff0e) + 'LOL',
            'Click [here]\n[x\ny]: //evil.lol/phish\n\n[x y]',
            '[a\nb\nc]:\n  /phish',
            '日本語.com'
        ]) {
            expect(publishing({ description }), description).toBe(false)
            expect(profile({ description }), description).toBe(false)
        }
        for (const description of [
            '千本桜。ありがとう！',
            '千本桜。Thanks!',
            'Mr. Smith asked for it.',
            'A song. Another line. The end.',
            'Tempo 1.5x, file v2.0 done',
            'Слушайте. Спасибо.'
        ]) {
            expect(publishing({ description }), description).toBe(true)
            expect(profile({ description }), description).toBe(true)
        }
    })
})

describe('a description', () => {
    it('holds no markdown image or link, no tag, and nothing that reads as an address', () => {
        for (const description of [
            '# Hi\n![x](https://tracker.example/p.png?u=1)',
            '![x][1]',
            '[free gems](https://phish.example)',
            '[free gems][1]\n\n[1]: somewhere',
            '<img src=x>',
            '<a href="x">y</a>',
            '</b>',
            '<!-- hidden -->',
            '<https://phish.example>',
            'visit https://phish.example',
            'visit HTTP://PHISH.EXAMPLE',
            'visit www.phish.example',
            'visit phish.com now',
            'visit ｐｈｉｓｈ．ｃｏｍ now',
            'join discord.gg/abcd',
            'mail me@phish.example',
            'javascript:alert(1)',
            'at 203.0.113.9 now'
        ]) {
            expect(publishing({ description }), description).toBe(false)
            expect(profile({ description }), description).toBe(false)
        }
        for (const description of [
            'Version 2.0 of my arrangement, e.g. for beginners.',
            'Mr. Smith asked for it: 3.5 stars!',
            'Tempo 1.5x, in C# minor [slow part] (second half)',
            '[free gems] (not a link in markdown)',
            'Ver.2 — 千本桜。Thanks!'
        ]) {
            expect(publishing({ description }), description).toBe(true)
            expect(profile({ description }), description).toBe(true)
        }
    })
})

describe('a handle', () => {
    it('cannot pass for Specy, an App, the owner or staff, however it is spelled', () => {
        for (const handle of [
            'sky_music_team',
            'genshinmusic_official',
            'spec_y',
            'sp3cy',
            'admln',
            'mod_team',
            'helpdesk',
            'specy',
            'the_specy_fan',
            'official_news',
            'skymusic',
            'support',
            'sky',
            'me'
        ]) {
            expect(handleReserved(handle), handle).toBe(true)
        }
        for (const handle of ['ayaka', 'skyler', 'sky_kid', 'modest', 'badminton_fan', 'k7wn2qx9ra']) {
            expect(handleReserved(handle), handle).toBe(false)
        }
    })
})

describe("the characters that pass for Latin ones, from Unicode's confusables.txt", () => {
    const ch = (...points: number[]) => String.fromCodePoint(...points)

    it('reads the characters the table had wrong as version 16.0.0 of the file does', () => {
        // Cyrillic ӏ is i in the file, not l (and i is read as l, as for any i).
        expect(profile({ name: 'Adm' + ch(0x04cf) + 'n' })).toBe(false)
        // Cyrillic Һ and Ԛ are not in the file; their small letters are, which the skeleton reads them as.
        const shha = 'Gens' + ch(0x04ba) + 'in Music'
        expect(profile({ name: shha }), shha).toBe(false)
        // Cyrillic п is Greek π in the file, not n; Han 丨 is no Latin letter, and Hangul ㅣ is Han 丨.
        for (const name of ['Admi' + ch(0x043f), 'Adm' + ch(0x4e28) + 'n', 'Adm' + ch(0x3163) + 'n']) {
            expect(profile({ name }), name).toBe(true)
        }
        // w as vv and d as cl are not in the file: they are letter tricks of our own.
        for (const handle of ['ovvner', 'aclmin', 'clev_tearn']) {
            expect(handleReserved(handle), handle).toBe(true)
        }
    })

    it('reads as Latin a character of each kind the file adds, and what NFKC makes Latin', () => {
        for (const name of [
            // Greek, small and capital.
            'Sky Mus' + ch(0x03b9) + 'c',
            'SPEC' + ch(0x03a5),
            // Cyrillic.
            'Sp' + ch(0x04bd) + 'cy',
            // Latin small capitals and other Latin letters.
            ch(0xa731) + 'pecy',
            'Spe' + ch(0x1d04) + 'y',
            // Signs common to scripts.
            'Sky Mus' + ch(0x2223) + 'c',
            // Han.
            'R' + ch(0x3007, 0x3007) + 't',
            // Mathematical letters, which NFKC makes plain Latin before the table is read.
            ch(0x1d412, 0x1d429, 0x1d41e, 0x1d41c, 0x1d432)
        ]) {
            expect(profile({ name }), name).toBe(false)
        }
        for (const name of ['Юлия', 'Борис', 'Ольга', 'Σοφία', '김민준', 'Işıl', 'Ayaka × Kazuha']) {
            expect(profile({ name }), name).toBe(true)
        }
    })
})

describe('the faults of the third review of 1 December 2026', () => {
    const ch = (...points: number[]) => String.fromCodePoint(...points)

    it('4: reads as Latin a character that NFKC would have turned into another, and letters of scripts no App is written in', () => {
        for (const name of [
            // The reviewer's name: Cyrillic, Greek, and the Greek lunate sigma, which NFKC makes a final sigma.
            ch(0x0405, 0x03c1, 0x0435, 0x03f2, 0x0443),
            'Spe' + ch(0x03f2) + 'y',
            'SPE' + ch(0x03f9) + 'Y',
            // Cherokee, Lisu and Armenian letters that pass for Latin ones.
            ch(0x13da) + 'pecy ' + ch(0x13a2) + 'eam',
            ch(0xa4e2, 0xa4d1, 0xa4f0, 0xa4da, 0xa4ec) + ' ' + ch(0xa4d4, 0xa4f0, 0xa4ee, 0xa4df),
            ch(0x054f) + 'pe' + ch(0x03f2, 0x0423)
        ]) {
            expect(profile({ name }), name).toBe(false)
        }
        // Names in scripts the Apps are not written in are names all the same.
        for (const name of ['สมชาย', 'محمد', 'Ελένη', 'Алексей', '田中太郎', 'Nguyễn Văn An', 'आरव', 'Արամ']) {
            expect(profile({ name }), name).toBe(true)
        }
    })

    it('6: refuses an address in a title, an artist and a name, and leaves the dots real titles are written with', () => {
        for (const title of [
            'FREE GEMS discord.gg/freegems',
            'join discord.gg/freegems',
            'see https://example.org',
            'www.example.org',
            'mail me@example.org',
            'discord dot gg slash x',
            'discord .gg/x',
            'discord' + ch(0x2027) + 'gg',
            'evil' + ch(0xff0e) + 'com'
        ]) {
            expect(publishing({ title }), title).toBe(false)
            expect(again({ title }), title).toBe(false)
        }
        expect(publishing({ artist: 'claim at evil.lol' })).toBe(false)
        expect(profile({ name: 'join discord.gg/freegems' })).toBe(false)
        for (const title of [
            'Mr.Children',
            'will.i.am',
            'Dr.Dre',
            'Vol.2',
            'Let.It.Go',
            'feat.Someone',
            'A.M.',
            'St. Elmo',
            'Song No.5 (ver.2)',
            'Ke$ha - TiK ToK',
            '千本桜。',
            'Dot to dot'
        ]) {
            expect(publishing({ title }), title).toBe(true)
            expect(publishing({ artist: title }), title).toBe(true)
        }
    })

    it('6: refuses in a description the dots the reviewer wrote, and leaves sentences be', () => {
        for (const description of [
            'discord dot gg slash x',
            'discord .gg/x',
            'discord' + ch(0x2027) + 'gg',
            'discord' + ch(0x2e31) + 'gg',
            'discord' + ch(0xa78f) + 'gg'
        ]) {
            expect(publishing({ description }), description).toBe(false)
            expect(profile({ description }), description).toBe(false)
        }
        for (const description of [
            'A calm song. Play it slowly.',
            'Connect the dots, then play it again',
            'From dot to dot',
            '第一段。第二段。',
            'Tempo 120 , key of C .'
        ]) {
            expect(publishing({ description }), description).toBe(true)
        }
    })
})

describe('the faults of the fourth review of 1 December 2026', () => {
    const ch = (...points: number[]) => String.fromCodePoint(...points)

    it('4: reads the tricks on every letter, and the letters drawn as small capitals or in shapes', () => {
        for (const name of [
            // A capital that passes for a Latin letter only through its small letter: Cherokee and Cyrillic.
            'Gensh' + ch(0x13a5) + 'n Music',
            'Sky Mus' + ch(0x13a5) + 'c',
            'O' + ch(0x051c) + 'NER',
            'Gensh' + ch(0xa646) + 'n Music',
            'A' + ch(0x0500) + 'min',
            // Small capitals, as sites that make "fancy text" write.
            'ꜱᴘᴇᴄʏ ᴛᴇᴀᴍ',
            'ᴀᴅᴍɪɴ',
            // Letters in filled squares and circles, and regional indicators.
            '🆂🅿🅴🅲🆈 ' + ch(0x13aa) + 'dm' + ch(0x13a5) + 'n',
            ch(0x1f162, 0x1f15f, 0x1f154, 0x1f152, 0x1f168),
            ch(0x1f1f8) + ' ' + ch(0x1f1f5) + ' ' + ch(0x1f1ea) + ' ' + ch(0x1f1e8) + ' ' + ch(0x1f1fe)
        ]) {
            expect(profile({ name }), name).toBe(false)
        }
        for (const name of ['ᴀʏᴀᴋᴀ', 'Ayaka ' + ch(0x1f1ef, 0x1f1f5), '🅰yaka', ch(0x13aa) + 'yaka']) {
            expect(profile({ name }), name).toBe(true)
        }
    })

    it('5: refuses an office word joined to another, and leaves the words that only hold one', () => {
        for (const name of [
            'ModTeam',
            'OfficialSupport',
            'AdminTeam',
            'TheAdmin',
            'theadmin',
            'supportteam',
            'TrueOwner',
            'StaffMod'
        ]) {
            expect(profile({ name }), name).toBe(false)
        }
        for (const handle of ['modteam', 'supportteam', 'thedev', 'devteam', 'realmod', 'team_theowner']) {
            expect(handleReserved(handle), handle).toBe(true)
        }
        for (const name of [
            'Badminton Fan',
            'Supporter',
            'Staffordshire',
            'Modest Mouse',
            'Devi',
            'Devan',
            'Amod',
            'Teamo',
            'Downer',
            'Rooted'
        ]) {
            expect(profile({ name }), name).toBe(true)
        }
        for (const handle of ['devi', 'modest', 'badminton', 'supporter', 'amod', 'themodest']) {
            expect(handleReserved(handle), handle).toBe(false)
        }
    })

    it('7: refuses the addresses the reviewer published as titles, and leaves the titles written with dots', () => {
        for (const title of [
            't.me/freegems',
            'see youtu.be/dQw4w9WgXcQ',
            'discord gg/freegems',
            'free gems: t.me',
            'wa.me/15551234567',
            'songs at example.to/x',
            'goo.gl/abc'
        ]) {
            expect(publishing({ title }), title).toBe(false)
            expect(publishing({ artist: title }), title).toBe(false)
            expect(profile({ name: title }), title).toBe(false)
        }
        expect(publishing({ description: 'discord gg/freegems' })).toBe(false)
        for (const title of [
            'Let.It.Be',
            'Call.Me',
            'Talk.To.Me',
            'Over.The.Top',
            'Road to/from home',
            'Me/You',
            'AC/DC',
            'Top 10: gg/wp',
            // A bare name under a domain that is also a word passes here: left to the automatic check and to reports.
            'freegems.me'
        ]) {
            expect(publishing({ title }), title).toBe(true)
        }
    })

    it("9: leaves the real names the rules refused, and still refuses Specy's name written in pieces", () => {
        for (const name of ['Dev Patel', 'Dev', 'Inspec Young', 'Clev', 'Aspec Yuki']) {
            expect(profile({ name }), name).toBe(true)
        }
        for (const name of [
            'Ad Min',
            'Dev Team',
            'Spe Cy',
            'My Spe Cy',
            'Sky Musicfan',
            'Bigsky Music',
            'xSpecyx',
            'Inspecyoung'
        ]) {
            expect(profile({ name }), name).toBe(false)
        }
        // A handle is still not an office word that is also a name.
        expect(handleReserved('dev')).toBe(true)
        expect(handleReserved('in_spec_young')).toBe(true)
    })
})
