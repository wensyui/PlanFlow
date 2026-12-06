"""Offline safety-gate tests for tests/e2e/real_supabase.py.

These tests never connect to Supabase, start a browser, or read real values from
.env. They validate the guard logic with fake configuration only.

Run from the repository root:
    python tests/e2e/real_supabase_guard_test.py
"""

import builtins
import contextlib
import importlib.util
import io
import sys
from pathlib import Path

MODULE_PATH = Path(__file__).resolve().parent / "real_supabase.py"
SPEC = importlib.util.spec_from_file_location("real_supabase_under_test", MODULE_PATH)
real = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(real)


def fake_env(**overrides):
    values = {
        "VITE_SUPABASE_URL": "https://abcdefghijklmnopqrst.supabase.co",
        "VITE_SUPABASE_PUBLISHABLE_KEY": "fake-publishable-key",
        "PLANFLOW_TEST_PROJECT_REF": "abcdefghijklmnopqrst",
        "PLANFLOW_TEST_ALLOW_WRITE": "1",
        "PLANFLOW_TEST_EMAIL": "alpha@test.example",
        "PLANFLOW_TEST_PASSWORD": "fake-password-a",
        "PLANFLOW_TEST_EMAIL_2": "beta@test.example",
        "PLANFLOW_TEST_PASSWORD_2": "fake-password-b",
    }
    values.update(overrides)
    return values


def expect_config_error(label, **overrides):
    try:
        real.validate_test_config(fake_env(**overrides))
    except RuntimeError as error:
        print(f"PASS {label}: {str(error)[:80]}")
        return
    raise AssertionError(f"{label} should be rejected")


def reset_gate():
    real._write_guard_passed = False
    real._authorized_emails = set()


def test_account_selection():
    try:
        real.parse_args([])
    except RuntimeError as error:
        print(f"PASS no account does not auto-run: {str(error)[:70]}")
    else:
        raise AssertionError("no account must not run tests")

    output = io.StringIO()
    with contextlib.redirect_stdout(output):
        account, selected = real.parse_args(["--list"])
    assert account is None and selected == []
    assert "Usage:" in output.getvalue()
    print("PASS --list works without an account and runs nothing")

    account, selected = real.parse_args(["--account", "B"])
    assert account == "B"
    assert "isolation" not in selected
    assert "empty" not in selected and "realtime-first-insert" not in selected
    assert "realtime-pending-conflict" not in selected
    assert "realtime-concurrent-conflict" not in selected
    print("PASS --account B defaults to B-only tests without D-only cases")

    account, selected = real.parse_args(["--account", "B", "realtime-pending-conflict"])
    assert account == "B" and selected == ["realtime-pending-conflict"]
    print("PASS pending-conflict test requires and accepts --account B")

    account, selected = real.parse_args(["--account", "B", "realtime-concurrent-conflict"])
    assert account == "B" and selected == ["realtime-concurrent-conflict"]
    print("PASS concurrent-conflict test requires and accepts --account B")

    account, selected = real.parse_args(["--account", "A"])
    assert account == "A" and "isolation" in selected
    print("PASS --account A keeps existing default coverage")

    try:
        real.parse_args(["--account", "C"])
    except RuntimeError as error:
        print(f"PASS --account C requires explicit tests: {str(error)[:70]}")
    else:
        raise AssertionError("C must require explicit test names")

    account, selected = real.parse_args(["--account", "C", "conflict"])
    assert account == "C" and selected == ["conflict"]
    print("PASS --account C accepts explicit single-account tests")

    try:
        real.parse_args(["--account", "D"])
    except RuntimeError as error:
        print(f"PASS --account D requires explicit tests: {str(error)[:70]}")
    else:
        raise AssertionError("D must require explicit test names")

    for test_name in ("realtime-first-insert", "empty"):
        account, selected = real.parse_args(["--account", "D", test_name])
        assert account == "D" and selected == [test_name]
    print("PASS --account D explicitly accepts first-insert and empty")

    account, selected = real.parse_args(["--account", "D", "conflict"])
    assert account == "D" and selected == ["conflict"]
    print("PASS --account D accepts explicit single-account tests")

    account, selected = real.parse_args(["--account", "BC"])
    assert account == "BC"
    assert set(selected) == {"realtime-bc-isolation", "realtime-bc-switch"}
    print("PASS --account BC defaults to B/C pair tests")

    for label, argv in [
        ("invalid account", ["--account", "E"]),
        ("B with isolation", ["--account", "B", "isolation"]),
        ("C with isolation", ["--account", "C", "isolation"]),
        ("A with empty", ["--account", "A", "empty"]),
        ("B with empty", ["--account", "B", "empty"]),
        ("C with empty", ["--account", "C", "empty"]),
        ("B with first insert", ["--account", "B", "realtime-first-insert"]),
        ("C with first insert", ["--account", "C", "realtime-first-insert"]),
        ("B with pair test", ["--account", "B", "realtime-bc-isolation"]),
        ("C with pair test", ["--account", "C", "realtime-bc-isolation"]),
        ("D with isolation", ["--account", "D", "isolation"]),
        ("D with pair test", ["--account", "D", "realtime-bc-isolation"]),
        ("D with pending conflict", ["--account", "D", "realtime-pending-conflict"]),
        ("D with concurrent conflict", ["--account", "D", "realtime-concurrent-conflict"]),
        ("A with pending conflict", ["--account", "A", "realtime-pending-conflict"]),
        ("C with pending conflict", ["--account", "C", "realtime-pending-conflict"]),
        ("BC with pending conflict", ["--account", "BC", "realtime-pending-conflict"]),
        ("A with concurrent conflict", ["--account", "A", "realtime-concurrent-conflict"]),
        ("C with concurrent conflict", ["--account", "C", "realtime-concurrent-conflict"]),
        ("BC with concurrent conflict", ["--account", "BC", "realtime-concurrent-conflict"]),
        ("BC with normal test", ["--account", "BC", "realtime"]),
        ("unknown test", ["--account", "B", "nope"]),
        ("unknown option", ["--account", "B", "--force"]),
    ]:
        try:
            real.parse_args(argv)
        except RuntimeError as error:
            print(f"PASS {label} rejected: {str(error)[:70]}")
        else:
            raise AssertionError(f"{label} should be rejected")

    config = real.validate_test_config(fake_env())
    real.configure_account("B", config)
    assert real.PRIMARY_EMAIL == "beta@test.example"
    assert real.PRIMARY_PASSWORD == "fake-password-b"
    real.configure_account("A", config)
    assert real.PRIMARY_EMAIL == "alpha@test.example"
    print("PASS selected account switches the primary credentials")

    assert real.has_active_pomodoro([
        {"id": "__planflow_meta__", "planflowMeta": {"activePomodoro": {"mode": "focus"}}}
    ])
    assert not real.has_active_pomodoro([
        {"id": "__planflow_meta__", "planflowMeta": {"activePomodoro": None}}
    ])
    assert real.has_active_timer([
        {"id": "__planflow_meta__", "planflowMeta": {"activeTimer": {"taskId": "t1"}}}
    ])
    assert not real.has_active_timer([
        {"id": "__planflow_meta__", "planflowMeta": {"activeTimer": None}}
    ])
    print("PASS active pomodoro and timer preflight helpers detect active state")


def test_config_accepts_two_accounts_without_whitelist():
    config = real.validate_test_config(fake_env())
    assert config["ref"] == "abcdefghijklmnopqrst"
    assert config["authorized_emails"] == {"alpha@test.example", "beta@test.example"}
    print("PASS two configured emails authorize automatically; no whitelist needed")


def test_project_ref_and_write_gate():
    expect_config_error("missing allow-write", PLANFLOW_TEST_ALLOW_WRITE="")
    expect_config_error("allow-write=0", PLANFLOW_TEST_ALLOW_WRITE="0")
    expect_config_error("ref mismatch", PLANFLOW_TEST_PROJECT_REF="zzzzzzzzzzzzzzzzzzzz")
    expect_config_error("missing project ref", PLANFLOW_TEST_PROJECT_REF="")
    expect_config_error("duplicate accounts", PLANFLOW_TEST_EMAIL_2="alpha@test.example")
    expect_config_error("missing second account", PLANFLOW_TEST_EMAIL_2="")


def test_write_helpers_refuse_before_gate():
    reset_gate()
    try:
        real.import_projects(None, [], Path("."))
    except RuntimeError as error:
        print(f"PASS import_projects blocked before gate: {str(error)[:70]}")
    else:
        raise AssertionError("import_projects must be blocked before the gate")

    try:
        real.login(None, "alpha@test.example", "fake-password-a")
    except RuntimeError as error:
        print(f"PASS login blocked before gate: {str(error)[:70]}")
    else:
        raise AssertionError("login must be blocked before the gate")


def test_interactive_gate_and_account_allowlist():
    config = real.validate_test_config(fake_env())
    original_isatty = sys.stdin.isatty
    original_input = builtins.input
    output = io.StringIO()
    try:
        reset_gate()
        sys.stdin.isatty = lambda: False
        try:
            with contextlib.redirect_stdout(output):
                real.require_write_gate(config, ["isolation"], "A")
        except RuntimeError as error:
            print(f"PASS non-interactive run refused: {str(error)[:70]}")
        else:
            raise AssertionError("non-interactive run must be refused")

        reset_gate()
        sys.stdin.isatty = lambda: True
        builtins.input = lambda prompt="": "NO"
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                real.require_write_gate(config, ["isolation"], "A")
        except RuntimeError as error:
            print(f"PASS wrong confirmation refused: {str(error)[:70]}")
        else:
            raise AssertionError("wrong confirmation must be refused")

        reset_gate()
        builtins.input = lambda prompt="": "OVERWRITE"
        with contextlib.redirect_stdout(output):
            real.require_write_gate(config, ["isolation"], "A")
        gate_output = output.getvalue()
        assert "alpha@test.example" in gate_output and "beta@test.example" in gate_output
        assert "OVERWRITE" in gate_output
        assert "fake-publishable-key" not in gate_output
        assert "fake-password-a" not in gate_output and "fake-password-b" not in gate_output
        print("PASS confirmation shows accounts/risk and does not print key or passwords")

        real.ensure_write_guard("alpha@test.example")
        real.ensure_write_guard("beta@test.example")
        print("PASS both configured accounts are authorized")

        try:
            real.ensure_write_guard("other@test.example")
        except RuntimeError as error:
            print(f"PASS unauthorized account refused: {str(error)[:70]}")
        else:
            raise AssertionError("unauthorized account must be refused")
    finally:
        sys.stdin.isatty = original_isatty
        builtins.input = original_input
        reset_gate()


def test_account_specific_write_allowlist():
    config = real.validate_test_config(fake_env())
    original_isatty = sys.stdin.isatty
    original_input = builtins.input
    try:
        reset_gate()
        sys.stdin.isatty = lambda: True
        builtins.input = lambda prompt="": "OVERWRITE"
        with contextlib.redirect_stdout(io.StringIO()):
            real.require_write_gate(config, ["conflict"], "B")
        real.ensure_write_guard("beta@test.example")
        print("PASS B mode allows account B")
        try:
            real.ensure_write_guard("alpha@test.example")
        except RuntimeError:
            print("PASS B mode refuses account A")
        else:
            raise AssertionError("B mode must refuse account A")

        reset_gate()
        with contextlib.redirect_stdout(io.StringIO()):
            real.require_write_gate(config, ["isolation"], "A")
        real.ensure_write_guard("alpha@test.example")
        real.ensure_write_guard("beta@test.example")
        print("PASS A mode with isolation allows A and B")

        reset_gate()
        with contextlib.redirect_stdout(io.StringIO()):
            real.require_write_gate(config, ["conflict"], "A")
        try:
            real.ensure_write_guard("beta@test.example")
        except RuntimeError:
            print("PASS single-account A mode refuses account B")
        else:
            raise AssertionError("A-only mode must refuse account B")
    finally:
        sys.stdin.isatty = original_isatty
        builtins.input = original_input
        reset_gate()


def test_main_defaults_without_network():
    original_argv = real.sys.argv
    try:
        real.sys.argv = ["real_supabase.py"]
        with contextlib.redirect_stdout(io.StringIO()):
            code = real.main()
        assert code == 2
        print("PASS main without --account exits without running tests")

        real.sys.argv = ["real_supabase.py", "--list"]
        with contextlib.redirect_stdout(io.StringIO()):
            code = real.main()
        assert code == 0
        print("PASS main --list exits without running tests or connecting")
    finally:
        real.sys.argv = original_argv


def test_c_account_guard():
    c_values = {
        "PLANFLOW_TEST_EMAIL_3": "gamma@test.example",
        "PLANFLOW_TEST_PASSWORD_3": "fake-password-c",
        "PLANFLOW_TEST_ALLOW_C": "1",
    }
    config = real.validate_test_config(fake_env(**c_values))
    assert config["c_enabled"] is True
    assert "gamma@test.example" in config["authorized_emails"]
    real.configure_account("C", config)
    assert real.PRIMARY_EMAIL == "gamma@test.example"
    real.configure_account("BC", config)
    assert real.PRIMARY_EMAIL == "beta@test.example"
    print("PASS account C requires explicit allow flag; BC pairs B with C")

    try:
        real.validate_test_config(fake_env(PLANFLOW_TEST_EMAIL_3="alpha@test.example"))
    except RuntimeError as error:
        print(f"PASS C cannot reuse A/B email: {str(error)[:70]}")
    else:
        raise AssertionError("C reusing A/B email must be rejected")

    try:
        real.validate_test_config(fake_env(
            PLANFLOW_TEST_EMAIL_3="gamma@test.example",
            PLANFLOW_TEST_PASSWORD_3="",
            PLANFLOW_TEST_ALLOW_C="1",
        ))
    except RuntimeError as error:
        print(f"PASS partial C credentials rejected: {str(error)[:70]}")
    else:
        raise AssertionError("partial C credentials must be rejected")

    no_allow = real.validate_test_config(fake_env(
        PLANFLOW_TEST_EMAIL_3="gamma@test.example",
        PLANFLOW_TEST_PASSWORD_3="fake-password-c",
    ))
    assert no_allow["c_enabled"] is False
    try:
        real.configure_account("C", no_allow)
    except RuntimeError as error:
        print(f"PASS C disabled without allow flag: {str(error)[:70]}")
    else:
        raise AssertionError("C must require allow flag")

    original_isatty = sys.stdin.isatty
    original_input = builtins.input
    try:
        reset_gate()
        sys.stdin.isatty = lambda: True
        builtins.input = lambda prompt="": "OVERWRITE"
        with contextlib.redirect_stdout(io.StringIO()):
            real.require_write_gate(config, ["conflict"], "C")
        real.ensure_write_guard("gamma@test.example")
        print("PASS C mode allows account C")
        for email in ("alpha@test.example", "beta@test.example"):
            try:
                real.ensure_write_guard(email)
            except RuntimeError:
                print(f"PASS C mode refuses {email.split('@')[0]}")
            else:
                raise AssertionError("C mode must refuse A/B")

        reset_gate()
        with contextlib.redirect_stdout(io.StringIO()):
            real.require_write_gate(config, ["realtime-bc-isolation"], "BC")
        real.ensure_write_guard("beta@test.example")
        real.ensure_write_guard("gamma@test.example")
        try:
            real.ensure_write_guard("alpha@test.example")
        except RuntimeError:
            print("PASS BC mode allows B/C and refuses A")
        else:
            raise AssertionError("BC mode must refuse A")
    finally:
        sys.stdin.isatty = original_isatty
        builtins.input = original_input
        reset_gate()


def test_d_account_guard():
    d_values = {
        "PLANFLOW_TEST_EMAIL_4": "delta@test.example",
        "PLANFLOW_TEST_PASSWORD_4": "fake-password-d",
        "PLANFLOW_TEST_ALLOW_D": "1",
    }
    config = real.validate_test_config(fake_env(**d_values))
    assert config["d_enabled"] is True
    assert "delta@test.example" in config["authorized_emails"]
    real.configure_account("D", config)
    assert real.PRIMARY_EMAIL == "delta@test.example"
    print("PASS account D requires explicit allow flag and becomes primary")

    for email in ("alpha@test.example", "beta@test.example"):
        try:
            real.validate_test_config(fake_env(
                PLANFLOW_TEST_EMAIL_4=email,
                PLANFLOW_TEST_PASSWORD_4="fake-password-d",
                PLANFLOW_TEST_ALLOW_D="1",
            ))
        except RuntimeError as error:
            print(f"PASS D cannot reuse {email.split('@')[0]}: {str(error)[:60]}")
        else:
            raise AssertionError("D reusing an A/B email must be rejected")

    try:
        real.validate_test_config(fake_env(
            PLANFLOW_TEST_EMAIL_3="gamma@test.example",
            PLANFLOW_TEST_PASSWORD_3="fake-password-c",
            PLANFLOW_TEST_ALLOW_C="1",
            PLANFLOW_TEST_EMAIL_4="gamma@test.example",
            PLANFLOW_TEST_PASSWORD_4="fake-password-d",
            PLANFLOW_TEST_ALLOW_D="1",
        ))
    except RuntimeError as error:
        print(f"PASS D cannot reuse enabled C email: {str(error)[:60]}")
    else:
        raise AssertionError("D reusing C email must be rejected")

    try:
        real.validate_test_config(fake_env(
            PLANFLOW_TEST_EMAIL_4="delta@test.example",
            PLANFLOW_TEST_PASSWORD_4="",
            PLANFLOW_TEST_ALLOW_D="1",
        ))
    except RuntimeError as error:
        print(f"PASS partial D credentials rejected: {str(error)[:70]}")
    else:
        raise AssertionError("partial D credentials must be rejected")

    no_allow = real.validate_test_config(fake_env(
        PLANFLOW_TEST_EMAIL_4="delta@test.example",
        PLANFLOW_TEST_PASSWORD_4="fake-password-d",
    ))
    assert no_allow["d_enabled"] is False
    try:
        real.configure_account("D", no_allow)
    except RuntimeError as error:
        print(f"PASS D disabled without allow flag: {str(error)[:70]}")
    else:
        raise AssertionError("D must require allow flag")

    original_isatty = sys.stdin.isatty
    original_input = builtins.input
    try:
        reset_gate()
        sys.stdin.isatty = lambda: True
        builtins.input = lambda prompt="": "OVERWRITE"
        with contextlib.redirect_stdout(io.StringIO()):
            real.require_write_gate(config, ["empty", "realtime-first-insert"], "D")
        real.ensure_write_guard("delta@test.example")
        print("PASS D mode allows account D for D-only tests")
        for email in ("alpha@test.example", "beta@test.example", "gamma@test.example"):
            try:
                real.ensure_write_guard(email)
            except RuntimeError:
                print(f"PASS D mode refuses {email.split('@')[0]}")
            else:
                raise AssertionError("D mode must refuse A/B/C")

        reset_gate()
        with contextlib.redirect_stdout(io.StringIO()):
            real.require_write_gate(config, ["conflict"], "B")
        real.ensure_write_guard("beta@test.example")
        try:
            real.ensure_write_guard("delta@test.example")
        except RuntimeError:
            print("PASS B mode refuses account D")
        else:
            raise AssertionError("B mode must refuse D")

        reset_gate()
        bc_config = real.validate_test_config(fake_env(
            **d_values,
            PLANFLOW_TEST_EMAIL_3="gamma@test.example",
            PLANFLOW_TEST_PASSWORD_3="fake-password-c",
            PLANFLOW_TEST_ALLOW_C="1",
        ))
        with contextlib.redirect_stdout(io.StringIO()):
            real.require_write_gate(bc_config, ["realtime-bc-isolation"], "BC")
        real.ensure_write_guard("beta@test.example")
        real.ensure_write_guard("gamma@test.example")
        try:
            real.ensure_write_guard("delta@test.example")
        except RuntimeError:
            print("PASS BC mode refuses account D")
        else:
            raise AssertionError("BC mode must refuse D")
    finally:
        sys.stdin.isatty = original_isatty
        builtins.input = original_input
        reset_gate()


def main():
    test_config_accepts_two_accounts_without_whitelist()
    test_project_ref_and_write_gate()
    test_write_helpers_refuse_before_gate()
    test_interactive_gate_and_account_allowlist()
    test_account_selection()
    test_account_specific_write_allowlist()
    test_c_account_guard()
    test_d_account_guard()
    test_main_defaults_without_network()
    print("ALL REAL SUPABASE GUARD TESTS PASSED")


if __name__ == "__main__":
    main()
