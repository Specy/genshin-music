<script lang="ts">
  import { asset } from '$app/paths';
  import { APP_NAME } from '$core/legacyConfig';
  import BaseBlogPost from '$cmp/blog/BaseBlogPost.svelte';
  import BlogImage from '$cmp/blog/BlogImage.svelte';
  import AppLink from '$cmp/AppLink.svelte';
  import Header from '$cmp/header/Header.svelte';
  import { shortcutsTable } from '$cmp/pages/ShortcutsTable.svelte';
  import { globalConfigStore } from '$stores/GlobalConfigStore.svelte';
  import { keyBinds } from '$stores/KeybindsStore.svelte';
  import { playerTutorialMetadata } from '$cmp/blog/posts/how-to-use-player';

  const playerShortcuts = keyBinds.getShortcutMap('player');
</script>

<BaseBlogPost metadata={playerTutorialMetadata}>
  <p class="blog-p">
    Play & Practice is meant to help you record a song by hand or practice an existing song with the
    two practice tools. <br />
    You can also import sheets made in the app / record audio of the keyboard and play freely, you also
    have a metronome to help you with the tempo. <br />
    If you want a simpler keyboard you can use the <AppLink href="/zen-keyboard"
      >Zen keyboard</AppLink
    > which has all the instruments and pitch settings, but bigger keyboard and simpler interface.<br
    />
    In the settings you can change the instrument, pitch, reverb, volume, keyboard size, etc... If you
    have a MIDI keyboard, you can connect it to your device, follow the <AppLink
      href="/blog/posts/connect-midi-device"
      >MIDI device
    </AppLink>
  </p>

  <Header type="h2" textSize="2rem" margin="1rem 0">How to use Play & Practice</Header>
  {#if APP_NAME !== 'Genshin'}
    <p class="blog-p">
      The images below are from the genshin version of the app, but the functionality is the same
    </p>
  {/if}
  <BlogImage
    src={asset('assets/blog/help-player.webp')}
    alt="The Play & Practice page"
    height="30rem"
  />
  <ol class="blog-ol">
    <li>
      Chooses how the selected song plays: the note plays it for you, the target starts the practice
      mode and the circle starts the approaching circles mode. You can switch while a song is open,
      it keeps the part of the song you selected.
    </li>
    <li>
      The visual sheet of the song. Each box is one moment of the song with the notes you press in
      it, and the highlighted box is where you are now. Press a box to see its options, and the
      button on the right makes the sheet bigger.
    </li>
    <li>
      The playback speed of the song, useful when you are trying to play along with the approaching
      circles mode
    </li>
    <li>Loops the song, so it starts again once it reaches the end</li>
    <li>
      Hides the notes on the keyboard in practice mode, so you can test your memory. The visual
      sheet stays visible.
    </li>
    <li>Stops the song</li>
    <li>
      This bar shows the progress of the song while you practice or play it. You can move the start
      and end markers to choose where the song or the practice starts and ends.
    </li>
    <li>Together with point (7), this restarts the song from the start marker</li>
    <li>
      In practice mode, these are the notes you should press now. Notes of the song's first layer
      are gold, notes of its other layers are blue.
    </li>
    <li>
      This ring tells you that the note comes next, once you have pressed all the notes that are lit
      up now.
    </li>
    <li>Turns the metronome on and off</li>
    <li>Opens the help menu, with a link to this guide and to the keybinds</li>
    <li>Opens the song library, where you can find songs to learn</li>
    <li>Opens your songs</li>
    <li>Opens the settings</li>
    <li>Goes back to the home page, where you can go to all the other pages</li>
  </ol>
  <p class="blog-p">
    When no song is playing, two more buttons are at the top: "Record" records the notes you play
    into a new song, and "Record audio" records the sound of everything you play and downloads it as
    an audio file.
  </p>
  <BlogImage
    src={asset('assets/blog/help-player-2.webp')}
    alt="The Play & Practice menu"
    height="36rem"
  />
  <p class="blog-p">
    When you open the songs menu, you will be shown this window. Your songs are split between
    composed and recorded songs, and the folders you create. The recorded songs are the ones which
    were recorded by hand, the composed songs are the ones which were made using the <AppLink
      href="/composer">composer</AppLink
    >. Here you can choose a song to play or practice, or download, change, rename and move it
    between your folders.
  </p>
  <ol class="blog-ol">
    <li>Imports a song file, for example one that somebody sent you</li>
    <li>Searches your songs by name</li>
    <li>Opens the composer to make a new song</li>
    <li>This is a song that you have saved in the app, pressing its name starts playing it.</li>
    <li>Plays the song, the same as pressing its name</li>
    <li>
      Starts the practice mode: the notes you have to press in that moment light up. This is meant
      to learn a song, and you can choose a section to repeat with the bar on the right of the
      screen.
    </li>
    <li>
      Starts the approaching circles mode: circles come towards the notes, and you press each note
      when its circle reaches it. It is harder than the practice mode and meant for when you already
      know the song, as it tests your muscle memory.
    </li>
    <li>Opens the menu of that song, the one shown in the picture</li>
    <li>Starts selecting songs, so you can act on several of them at once</li>
    <li>Renames the song</li>
    <li>Moves the song into one of your folders</li>
    <li>Opens the song in the composer</li>
    <li>
      Downloads the song in the app's own format. This is the one to use to share it with other
      people or to back up your songs.
    </li>
    <li>
      Downloads the song as a MIDI file. MIDI cannot store some of the information the app needs, so
      some of it is lost: use it only to open the song in another app.
    </li>
    <li>Saves the song as an audio file</li>
    <li>Deletes the song</li>
    <li>Creates a folder to keep your songs in</li>
    <li>Downloads all your songs at once, as a backup</li>
  </ol>
  <Header type="h2" textSize="2rem" margin="1rem 0">Settings</Header>
  <BlogImage
    src={asset('assets/blog/help-player-3.webp')}
    alt="The Play & Practice settings"
    height="36rem"
  />
  <ol class="blog-ol">
    <li>
      <b class="blog-b">Instrument</b>: The instrument of the keyboard, and its volume under it
    </li>
    <li>
      <b class="blog-b">Pitch</b>: The pitch of the instrument
    </li>
    <li>
      <b class="blog-b">Tempo (BPM)</b>: The BPM which will be saved when you record a song, also
      used for the metronome
    </li>
    <li>
      <b class="blog-b">Reverb (cave mode)</b>: Makes the instrument sound like you are in a cave.
    </li>
    <li>
      <b class="blog-b">Keep my instrument and pitch when a song opens</b>: Off by default, so a
      song you select plays with its own instrument, pitch and reverb. Turn it on to play songs with
      yours instead, for example to hear how a song sounds on another instrument: the song keeps its
      keys, and notes on keys your instrument doesn't have stay silent
    </li>
    <li>
      <b class="blog-b">Metronome beats</b>: Set how many beats to use in the metronome, every nth
      beats there will be a different sound played
    </li>
    <li>
      <b class="blog-b">Metronome volume</b>: The volume of the metronome
    </li>
    <li>
      <b class="blog-b">Note name type</b>: Sets the kind of text to show inside of the note
    </li>
    <li>
      <b class="blog-b">Keyboard size</b>: Scales the size of the keyboard up/down
    </li>
    <li>
      <b class="blog-b">Keyboard vertical position</b>: Pushes the keyboard up or down
    </li>
    <li>
      <b class="blog-b">Note animation</b>: Show an animation when you press the note
    </li>
    <li>
      <b class="blog-b">Show visual sheet</b>: Show the visual sheet above the keyboard. This helps
      to visualize the notes that are about to be played. Useful both in practice and playback of a
      song.
    </li>
    <li>
      <b class="blog-b">Approach rate</b>: When playing the "approaching circles" mode, this is how
      many ms the note will take from when it appears, to when it should be pressed.
    </li>
    <li>
      <b class="blog-b">Number of rows in visual sheet</b>: How many rows of boxes the visual sheet
      shows. More rows might cause lag.
    </li>
    <li>
      <b class="blog-b">Number of columns in visual sheet</b>: How many boxes each row of the visual
      sheet has. More columns might cause lag.
    </li>
    <li>
      <b class="blog-b">Loop song selection in practice mode</b>: When you reach the end of the part
      you selected in practice mode, it starts again from the beginning of it
    </li>
    <li>
      <b class="blog-b">Hide notes in practice mode</b>: The same as button (5) of the first
      picture, it hides the notes on the keyboard in practice mode so you can test your memory
    </li>
    <li>
      <b class="blog-b">Connect MIDI keyboard</b>: Lets you play with a MIDI keyboard, follow the <AppLink
        href="/blog/posts/connect-midi-device">MIDI device</AppLink
      > guide to set it up
    </li>
    <li>
      <b class="blog-b">Change app theme</b>: Opens the theme page, where you can change the colors
      and background of the app
    </li>
    <li>
      <b class="blog-b">Language</b>: The language of the app
    </li>
    <li>
      <b class="blog-b">Storage</b>: Whether your browser agreed to keep your songs. If it says "not
      persisted", the browser might delete them when your device runs low on storage, so download a
      backup every now and then.
    </li>
  </ol>
  {#if !globalConfigStore.state.IS_MOBILE}
    <Header type="h2" textSize="2rem">Play & Practice shortcuts</Header>
    <p class="blog-p">
      Play & Practice has some shortcuts you can use, if you want to change them, go to the <AppLink
        href="/keybinds">keybinds page</AppLink
      >
    </p>
    {@render shortcutsTable(playerShortcuts, 'margin-top:1rem')}
  {/if}
</BaseBlogPost>
