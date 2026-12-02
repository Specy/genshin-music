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
  <circle cx="48" cy="48" r="24" fill="currentColor" fill-opacity="0.45" />
  <g fill="currentColor">
    <circle cx="48" cy="48" r="17.5" />
    <path
      d="M48 9.5C50 9.5 51.5 11.2 52.7 18.2C53.2 21.2 51.4 23 48 23C44.6 23 42.8 21.2 43.3 18.2C44.5 11.2 46 9.5 48 9.5Z"
    />
    <path
      transform="rotate(90 48 48)"
      d="M48 9.5C50 9.5 51.5 11.2 52.7 18.2C53.2 21.2 51.4 23 48 23C44.6 23 42.8 21.2 43.3 18.2C44.5 11.2 46 9.5 48 9.5Z"
    />
    <path
      transform="rotate(180 48 48)"
      d="M48 9.5C50 9.5 51.5 11.2 52.7 18.2C53.2 21.2 51.4 23 48 23C44.6 23 42.8 21.2 43.3 18.2C44.5 11.2 46 9.5 48 9.5Z"
    />
    <path
      transform="rotate(270 48 48)"
      d="M48 9.5C50 9.5 51.5 11.2 52.7 18.2C53.2 21.2 51.4 23 48 23C44.6 23 42.8 21.2 43.3 18.2C44.5 11.2 46 9.5 48 9.5Z"
    />
    <path
      transform="rotate(45 48 48)"
      d="M48 11.5C49.8 11.5 51.2 13 52.2 18.8C52.6 21.4 51 23 48 23C45 23 43.4 21.4 43.8 18.8C44.8 13 46.2 11.5 48 11.5Z"
    />
    <path
      transform="rotate(135 48 48)"
      d="M48 11.5C49.8 11.5 51.2 13 52.2 18.8C52.6 21.4 51 23 48 23C45 23 43.4 21.4 43.8 18.8C44.8 13 46.2 11.5 48 11.5Z"
    />
    <path
      transform="rotate(225 48 48)"
      d="M48 11.5C49.8 11.5 51.2 13 52.2 18.8C52.6 21.4 51 23 48 23C45 23 43.4 21.4 43.8 18.8C44.8 13 46.2 11.5 48 11.5Z"
    />
    <path
      transform="rotate(315 48 48)"
      d="M48 11.5C49.8 11.5 51.2 13 52.2 18.8C52.6 21.4 51 23 48 23C45 23 43.4 21.4 43.8 18.8C44.8 13 46.2 11.5 48 11.5Z"
    />
  </g>
</svg>
