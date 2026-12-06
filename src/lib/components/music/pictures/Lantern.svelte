<script lang="ts">
  // A drawing of the set of profile pictures: ProfilePicture.svelte draws it, and decides
  // everything else about it.
</script>

<svg
  class="profile-drawing"
  xmlns="http://www.w3.org/2000/svg"
  viewBox="0 0 96 96"
  aria-hidden="true"
>
  <ellipse cx="48" cy="45" rx="23" ry="21.5" fill="currentColor" fill-opacity="0.45" />
  <g fill="currentColor">
    <rect x="43" y="11.5" width="10" height="7.5" rx="3.7" />
    <rect x="31" y="18" width="34" height="6.5" rx="3.2" />
    <rect x="33" y="65.5" width="30" height="6.5" rx="3.2" />
    <path
      fill-rule="evenodd"
      d="M33 23H63C70.8 29 75 36.5 75 45C75 53.5 70.8 61 63 67H33C25.2 61 21 53.5 21 45C21 36.5 25.2 29 33 23ZM33 27.5C28.4 32 26.2 38 26.2 45C26.2 52 28.4 58 33 62.5H36.8C34.2 57 33 51.2 33 45C33 38.8 34.2 33 36.8 27.5H33ZM42.8 27.5C40.4 33 39.2 38.8 39.2 45C39.2 51.2 40.4 57 42.8 62.5H53.2C55.6 57 56.8 51.2 56.8 45C56.8 38.8 55.6 33 53.2 27.5H42.8ZM59.2 27.5C61.8 33 63 38.8 63 45C63 51.2 61.8 57 59.2 62.5H63C67.6 58 69.8 52 69.8 45C69.8 38 67.6 32 63 27.5H59.2Z"
    />
    <rect x="46" y="71" width="4" height="7" rx="2" />
    <path
      d="M44.5 76.5H51.5L53.5 83.2C53.8 84.5 52.8 85.5 51.5 85.5H44.5C43.2 85.5 42.2 84.5 42.5 83.2L44.5 76.5Z"
    />
  </g>
</svg>
