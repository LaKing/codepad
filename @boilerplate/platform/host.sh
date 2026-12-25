# Select by kernel before sourcing project settings. Do not source application links as host policy.
case "$(uname -s)" in
    Linux) source "$(dirname "${BASH_SOURCE[0]}")/linux.sh" || return 1 ;;
    Darwin) source "$(dirname "${BASH_SOURCE[0]}")/darwin.sh" || return 1 ;;
    *) echo "Unsupported Boilerplate host" >&2; return 1 ;;
esac
