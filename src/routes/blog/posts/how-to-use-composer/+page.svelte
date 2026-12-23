<script lang="ts">
  import { asset } from '$app/paths';
  import { APP_NAME } from '$core/legacyConfig';
  import { NoteLayer } from '$core/Songs/Layer';
  import BaseBlogPost from '$cmp/blog/BaseBlogPost.svelte';
  import BlogImage from '$cmp/blog/BlogImage.svelte';
  import AppLink from '$cmp/AppLink.svelte';
  import Header from '$cmp/header/Header.svelte';
  import {
    COMPOSER_WHEEL_SHORTCUTS,
    fixedShortcutsTable,
    shortcutsTable,
  } from '$cmp/pages/ShortcutsTable.svelte';
  import { globalConfigStore } from '$stores/GlobalConfigStore.svelte';
  import { keyBinds } from '$stores/KeybindsStore.svelte';
  import { composerTutorialMetadata } from '$cmp/blog/posts/how-to-use-composer';

  const composerShortcuts = keyBinds.getShortcutMap('composer');
</script>

<BaseBlogPost metadata={composerTutorialMetadata}>
  <p class="blog-p">
    The composer is made to help you create and edit songs, it allows you to use multiple
    instruments, each of them with different pitches, reverb, volume etc... <br />
    It is a simple music DAW with which you can even create rather complex songs (there will be some examples
    after)
  </p>
  {#if APP_NAME !== 'Genshin'}
    <p class="blog-p">
      The images below are from the genshin version of the app, but the functionality is the same
    </p>
  {/if}
  <BlogImage src={asset('assets/blog/help-composer.webp')} alt="Composer UI" height="30rem" />
  <ol class="blog-ol">
    <li>Plays the song from the selected column, press it again to stop</li>
    <li>Undoes or redoes your last edits</li>
    <li>
      Layer selection, here you can select your current layer, and create other ones with the "+"
      button at the end of the list. Each layer can have a different instrument, pitch, reverb,
      volume, etc...<br />To make it easier to distinguish between layers, each of them has a
      different icon inside the canvas, the one shown on the top right of its button, so you can
      identify more easily which note is part of what layer <br />
    </li>
    <li>
      The selected layer has three more buttons: the gear opens its settings (more about them at the
      end of this post), the eye hides its notes in the canvas when another layer is selected, and
      "Solo" plays only this layer, muting the others.
    </li>
    <li>
      The selected column. The notes you play on the keyboard are added to it, and the song plays
      from here
    </li>
    <li>
      Go to the previous / next breakpoint. A breakpoint is a marker in the song that you will be
      able to "jump" to
    </li>
    <li>
      This is a "timeline" where all breakpoints will be shown, the window inside of it shows you
      which piece of the song is currently visible in the composer canvas. You can drag this window
      to quickly move inside the song
    </li>
    <li>Adds a breakpoint on the selected column, or removes the one that is already there</li>
    <li>Adds a column after the selected one</li>
    <li>Removes the selected column</li>
    <li>
      Adds a new page of columns at the end of the song, one for each beat of four measures (12
      columns with 3 beat marks, 16 with 4)
    </li>
    <li>Opens the tools, there will be more information about them in this post</li>
    <li>
      Those are the "tempo changers", they are meant to change the tempo of a single column. The
      number (1/2, 1/4, etc...) tells you how much that column is gonna last compared to the song's
      BPM. You can use it to have little "bursts" of quick notes, or also to make a whole section go
      faster. If you see yourself using a lot of them, it might be better to increase (double) the
      BPM of your song
    </li>
    <li>
      The keyboard of the selected layer. Pressing a note adds it to the selected column, pressing
      it again removes it
    </li>
    <li>The name of the song, and where you are in it compared to its whole length</li>
  </ol>
  <Header type="h2" textSize="2rem">Composer Tools</Header>
  <p class="blog-p">
    The composer has useful tools that you can use to make it easier to edit/compose a song. <br />
    A very useful tool is the MIDI conversion, which transposes a MIDI song into a format that can be
    used in the app. For more info on how to use it, go to the <AppLink
      href="/blog/posts/midi-transpose">Midi conversion guide</AppLink
    >. Also similar is a video/audio transposer, find more info in the <AppLink
      href="/blog/posts/video-audio-transpose">Audio conversion guide</AppLink
    >.
  </p>
  <p class="blog-p">
    This next tools are the ones available by clicking the "tools" button on the right of the
    composer
  </p>
  <BlogImage
    src={asset('assets/blog/help-composer-2.webp')}
    alt="Composer tools UI"
    height="30rem"
  />
  <ol class="blog-ol">
    <li>
      These are the currently selected columns, the operations like copy/erase/delete will be
      applied to them. You can select more columns by moving the canvas to the left/right, if you
      want to clear the selection, press the "clear selection" button (3). This mode is called the
      "selection" mode.
    </li>
    <li>
      With this you can decide to which layers to apply those tools, you can either select to make
      it apply to all layers, or only to the currently selected layer.
    </li>
    <li>Clears the selection</li>
    <li>
      Copies the notes in the selected columns. Once you press it, the selection will be cleared and
      you will enter the "insert" mode, the next image will show you more info for it. The "cut"
      button under it is how you move notes: it marks the selected notes, and they leave their place
      only when you paste them somewhere else. Until then nothing changes, and clearing the
      selection or closing the tools leaves the song as it was.
    </li>
    <li>
      Paste and insert, they stay disabled until you "copy" or "cut" some notes. After a cut, they
      move the notes instead of copying them, and pressing "undo" once puts them back.
    </li>
    <li>
      The "erase" button will erase all the notes that are currently selected, if you selected all
      layers, it will clear the contents of the whole columns, while if you selected only one layer,
      it will clear the notes of that layer.
    </li>
    <li>
      The "delete" button is only available when all layers are selected, it will delete all the
      selected columns.
    </li>
    <li>
      The "move notes up/down" buttons will move the notes you selected one position up or down, be
      careful when a note is on the edges of the canvas, if they go "beyond" it, they will be
      deleted. You can always press "undo" to go back to the last edit
    </li>
    <li>
      When you are in the selection mode, you can also press the tempo changers to set the tempo
      changer of that whole selection.
    </li>
  </ol>
  <BlogImage
    src={asset('assets/blog/help-composer-3.webp')}
    alt="Composer tools selected notes UI"
  />
  <p class="blog-p">Once having copied the notes you want, you will be inside the "insert" mode.</p>
  <ol class="blog-ol">
    <li>
      Inserting will put the notes from the currently selected column, without creating new columns <br
      />
      Pasting will create new columns (as many as needed) and paste inside of it, the notes you copied
      before.
    </li>
    <li>
      If you want to clear the current selection and select more notes, you can press the "clear
      selection" button, this will also make you exit the insert mode.
    </li>
  </ol>
  <BlogImage
    src={asset('assets/blog/help-composer-4.webp')}
    alt="Composer settings"
    height="36rem"
  />
  <p class="blog-p">
    Those are the settings of the composer, you can open it by pressing the settings button in the
    side menu
  </p>
  <ol class="blog-ol">
    <li>
      <b class="blog-b">Tempo (BPM)</b>: This setting will set the Beats Per Minute of the whole
      song, one column will last for as long as (60000ms / bpm), for example with a bpm of 200, one
      column will last for (60000ms / 200) = 300ms.
    </li>
    <li>
      <b class="blog-b">Base pitch</b>: This is the default pitch of all instruments, you can
      override the pitch of a single instrument inside the settings of the instrument.
    </li>
    <li>
      <b class="blog-b">Base reverb (cave mode)</b>: This will enable reverb by default for all
      instruments in the song, you can override this in the instrument.
    </li>
    <li>
      <b class="blog-b">Beat marks</b>: The number of beats per measure, 3 for 3/4 and 4 for 4/4.
      The canvas is split into measures of this many beats, you can use those to help yourself with
      the tempo of the song.
    </li>
    <li>
      <b class="blog-b">Note name type</b>: The name that the notes in the keyboard of the composer
      will use.
    </li>
    <li>
      <b class="blog-b">Number of visible columns</b>: The number of columns that will be visible at
      a time in the canvas. Warning, a high value might cause lags, if you have lag issues, try to
      reduce this value.
    </li>
    <li>
      <b class="blog-b">Autosave changes</b>: It will auto save the changes you applied to a song
      every 5 edits, and when you change page or song.
    </li>
    <li>
      <b class="blog-b">Put next/previous column buttons around keyboard</b>: This adds two buttons
      on the left and right of the keyboard that selects the previous and next columns.
    </li>
    <li>
      <b class="blog-b">Smooth scrolling</b>: While the song plays, the canvas glides through each
      column instead of jumping to the next one.
    </li>
    <li>
      <b class="blog-b">Normal / PRO composer</b>: The PRO composer shows every semitone as its own
      row, with all the notes at their real pitch, and lets you add or remove notes by tapping the
      canvas itself.
    </li>
    <li>
      <b class="blog-b">Connect MIDI keyboard</b>: You can use a MIDI keyboard to make it easier to
      compose a song, by using the keyboard to select/deselect notes.
      <br /> If you want to know how to connect your MIDI keyboard, follow the <AppLink
        href="/blog/posts/connect-midi-device">connect MIDI device</AppLink
      > guide.
    </li>
    <li>
      <b class="blog-b">Change app theme</b>: Opens the theme picker so you can change the colors
      and background used by the composer and the rest of the app.
    </li>
    <li>
      <b class="blog-b">Language</b>: The language of the app
    </li>
  </ol>
  <BlogImage
    src={asset('assets/blog/help-composer-5.webp')}
    alt="Instrument settings"
    height="36rem"
  />
  <p class="blog-p">
    This is the layer settings, on the left there is the layer selection, the highlighted one is the
    currently selected layer, to create a new layer, press the "+" button at the end of the list.
    The icon on the top right of each layer is the same icon used inside the canvas for that
    instrument, you can have as many as {NoteLayer.MAX_LAYERS} layers. The sections of the settings (Sound,
    Mix, Display and Arrange layer) can be folded with the arrow on their right.
  </p>
  <ol class="blog-ol">
    <li>Opens the settings of this layer, the window on the right.</li>
    <li>
      Toggles the visibility of this layer inside the canvas. If the layer is hidden, when it is
      deselected, the notes of this layer won't be visible inside the canvas.
    </li>
    <li>Plays only this layer, muting all the others</li>
    <li>
      This is the name of the layer which you will be able to see in the layer selection, click it
      to change it. If left empty, it will show the instrument name.
    </li>
    <li>This is the instrument of this layer.</li>
    <li>
      This is the pitch of this instrument, leave it as "Use song pitch" to use whichever pitch the
      song is using.
    </li>
    <li>
      This is the reverb selection, it will set the instrument to have or not the reverb, leave it
      to "Use song reverb" to use the value of the song is using.
    </li>
    <li>
      This will let you choose the volume for this instrument, a higher value might cause
      distortions in the audio. If you hear distortions, try to lower the volume of the instrument.
      You can also press the speaker button to mute this instrument.
    </li>
    <li>
      The pan moves the sound of this instrument to the left or to the right, the button next to it
      puts it back in the center.
    </li>
    <li>
      This lets you choose which icon you want to see inside the canvas for this instrument. As
      there are only a few icons, those will have to be repeated in case you have many instruments.
    </li>
    <li>This will move the layer one position up or down, just used to organise layers.</li>
    <li>
      Moves all the notes of this layer into the layer above or below it, and removes this one.
    </li>
    <li>Deletes this layer and its notes</li>
    <li>Closes the settings</li>
  </ol>
  {#if !globalConfigStore.state.IS_MOBILE}
    <Header type="h2" textSize="2rem" margin="1rem 0">Composer shortcuts</Header>
    <p class="blog-p">
      The composer has some shortcuts you can use, if you want to change them, go to the <AppLink
        href="/keybinds">keybinds page</AppLink
      >
    </p>
    {@render shortcutsTable(composerShortcuts, 'margin-top:1rem')}
    {@render fixedShortcutsTable(COMPOSER_WHEEL_SHORTCUTS, 'margin-top:0.4rem')}
  {/if}
</BaseBlogPost>
