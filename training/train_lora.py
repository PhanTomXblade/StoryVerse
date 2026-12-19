import argparse
import json
import math
import random
from pathlib import Path

import peft
import torch
import transformers
from peft import LoraConfig, TaskType, get_peft_model
from torch.nn import functional as F
from transformers import AutoModelForCausalLM, AutoTokenizer


ROOT = Path(__file__).resolve().parent
MODEL = "Qwen/Qwen2.5-0.5B-Instruct"
REVISION = "7ae557604adf67be50417f59c2c2f167def9a775"


def read_examples(path):
    examples = []
    for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        messages = json.loads(line)["messages"]
        if [message["role"] for message in messages] != ["system", "user", "assistant"]:
            raise ValueError(f"{path.name}:{number} must contain one system, user and assistant message")
        context = json.loads(messages[1]["content"])
        target = json.loads(messages[2]["content"])
        if context["mode"] != "roleplay" or target["speaker"] != context["speaker"]:
            raise ValueError(f"{path.name}:{number} needs a roleplay target for the requested character")
        examples.append((f"{path.stem}:{number}", messages, context))
    if not examples:
        raise ValueError(f"{path} is empty")
    return examples


def encode(tokenizer, messages, max_tokens):
    prompt = tokenizer.apply_chat_template(
        messages[:-1], tokenize=True, add_generation_prompt=True,
    )
    full = tokenizer.apply_chat_template(messages, tokenize=True)
    if full[:len(prompt)] != prompt or len(full) <= len(prompt):
        raise ValueError("The chat template did not preserve the assistant generation prefix")
    if len(full) > max_tokens:
        raise ValueError(f"Example has {len(full)} tokens, exceeding --max-tokens={max_tokens}")
    return full, len(prompt)


def assistant_loss(model, tokens, prompt_length, device):
    ids = torch.tensor([tokens], device=device)
    targets = ids[:, prompt_length:]
    # Include the final prompt position, which predicts the first assistant token.
    logits = model(ids, use_cache=False, logits_to_keep=targets.shape[1] + 1).logits
    return F.cross_entropy(logits[0, :-1].float(), targets[0])


@torch.inference_mode()
def evaluate(model, tokenizer, examples, encoded, device):
    model.eval()
    results = []
    for (example_id, messages, context), (tokens, prompt_length) in zip(
        examples, encoded, strict=True,
    ):
        loss = assistant_loss(model, tokens, prompt_length, device).item()
        prompt = torch.tensor([tokens[:prompt_length]], device=device)
        generated = model.generate(
            input_ids=prompt, attention_mask=torch.ones_like(prompt),
            do_sample=False, max_new_tokens=256, use_cache=True,
            pad_token_id=tokenizer.pad_token_id,
        )[0, prompt_length:]
        response = tokenizer.decode(generated, skip_special_tokens=True)
        results.append({
            "id": example_id, "scene": context["story"]["title"],
            "speaker": context["speaker"], "player": context["text"],
            "memories": context["memories"],
            "reference": json.loads(messages[2]["content"]),
            "response": response, "assistant_token_nll": loss,
        })
        print(f"  {example_id}: NLL {loss:.3f}, generated {len(generated)} tokens", flush=True)
    return results


def train(model, encoded, device, epochs, seed):
    model.train()
    model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
    parameters = [parameter for parameter in model.parameters() if parameter.requires_grad]
    optimizer = torch.optim.AdamW(parameters, lr=2e-4)
    rng = random.Random(seed)
    history = []
    for epoch in range(epochs):
        order = list(range(len(encoded)))
        rng.shuffle(order)
        epoch_loss = 0.0
        for start in range(0, len(order), 2):
            batch = order[start:start + 2]
            optimizer.zero_grad(set_to_none=True)
            for index in batch:
                tokens, prompt_length = encoded[index]
                loss = assistant_loss(model, tokens, prompt_length, device)
                if not math.isfinite(loss.item()):
                    raise RuntimeError(f"Non-finite training loss at example {index + 1}")
                epoch_loss += loss.item()
                (loss / len(batch)).backward()
            torch.nn.utils.clip_grad_norm_(parameters, 1.0, error_if_nonfinite=True)
            optimizer.step()
        average = epoch_loss / len(encoded)
        history.append(average)
        print(f"Epoch {epoch + 1}/{epochs}: assistant token NLL {average:.3f}", flush=True)
    model.gradient_checkpointing_disable()
    return history


def main():
    parser = argparse.ArgumentParser(description="Train and evaluate a local StoryVerse LoRA adapter.")
    parser.add_argument("--output", type=Path, required=True, help="New directory for the run")
    parser.add_argument("--model-dir", type=Path, help="Local snapshot of the pinned Qwen checkpoint")
    parser.add_argument("--add-train-data", type=Path, action="append", default=[],
                        help="Additional training JSONL alongside the original dataset; repeat as needed")
    parser.add_argument("--epochs", type=int, default=5)
    parser.add_argument("--max-tokens", type=int, default=2048)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()
    if args.epochs < 1 or args.max_tokens < 1:
        parser.error("--epochs and --max-tokens must be positive")
    if not torch.cuda.is_available() or not torch.cuda.is_bf16_supported():
        parser.error("This configuration requires a CUDA GPU with bfloat16 support")
    model_source = MODEL
    model_options = {"revision": REVISION}
    if args.model_dir is not None:
        snapshot_revision = (args.model_dir / "revision.txt").read_text(encoding="ascii").strip()
        if snapshot_revision != REVISION:
            parser.error(f"Expected model revision {REVISION}, found {snapshot_revision}")
        model_source = str(args.model_dir)
        model_options = {"local_files_only": True}

    torch.manual_seed(args.seed)
    train_paths = [ROOT / "roleplay-train.jsonl", *args.add_train_data]
    train_examples = [example for path in train_paths for example in read_examples(path)]
    eval_examples = read_examples(ROOT / "roleplay-eval.jsonl")
    for get_identity in (lambda context: context["story"]["title"], lambda context: context["speaker"]):
        train_ids = {get_identity(context) for _, _, context in train_examples}
        eval_ids = {get_identity(context) for _, _, context in eval_examples}
        if train_ids & eval_ids:
            raise ValueError(f"Training and evaluation overlap: {sorted(train_ids & eval_ids)}")

    args.output.mkdir(parents=True, exist_ok=False)
    device = torch.device("cuda")
    print(f"Loading {MODEL} on {torch.cuda.get_device_name(device)}", flush=True)
    tokenizer = AutoTokenizer.from_pretrained(model_source, **model_options)
    train_tokens = [encode(tokenizer, messages, args.max_tokens) for _, messages, _ in train_examples]
    eval_tokens = [encode(tokenizer, messages, args.max_tokens) for _, messages, _ in eval_examples]
    print(f"{len(train_tokens)} train, {len(eval_tokens)} held out, "
          f"{max(len(tokens) for tokens, _ in train_tokens + eval_tokens)} max tokens", flush=True)
    model = AutoModelForCausalLM.from_pretrained(
        model_source, dtype=torch.bfloat16, attn_implementation="sdpa", **model_options,
    ).to(device)
    print("Base model evaluation", flush=True)
    baseline = evaluate(model, tokenizer, eval_examples, eval_tokens, device)
    (args.output / "baseline.json").write_text(
        json.dumps(baseline, ensure_ascii=False, indent=2) + "\n", encoding="utf-8",
    )

    model = get_peft_model(model, LoraConfig(
        task_type=TaskType.CAUSAL_LM, r=8, lora_alpha=16, lora_dropout=0.05,
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj"],
    ))
    model.print_trainable_parameters()
    torch.cuda.reset_peak_memory_stats()
    history = train(model, train_tokens, device, args.epochs, args.seed)
    peak_memory = round(torch.cuda.max_memory_allocated() / 2**20)
    adapter = model.peft_config["default"]
    adapter.base_model_name_or_path = MODEL
    adapter.revision = REVISION
    model.save_pretrained(args.output / "adapter")
    tokenizer.save_pretrained(args.output / "adapter")

    print("Tuned model evaluation", flush=True)
    tuned = evaluate(model, tokenizer, eval_examples, eval_tokens, device)
    report = {
        "model": MODEL, "revision": REVISION, "seed": args.seed,
        "device": torch.cuda.get_device_name(device), "peak_training_mib": peak_memory,
        "versions": {"torch": torch.__version__, "transformers": transformers.__version__, "peft": peft.__version__},
        "train_examples": len(train_examples), "eval_examples": len(eval_examples),
        "training_files": [path.name for path in train_paths],
        "optimizer_steps": args.epochs * math.ceil(len(train_examples) / 2),
        "train_mean_token_nll_by_epoch": history,
        "baseline_mean_token_nll": sum(row["assistant_token_nll"] for row in baseline) / len(baseline),
        "tuned_mean_token_nll": sum(row["assistant_token_nll"] for row in tuned) / len(tuned),
        "examples": [
            {**row, "baseline_response": base["response"], "baseline_token_nll": base["assistant_token_nll"]}
            for base, row in zip(baseline, tuned, strict=True)
        ],
    }
    (args.output / "evaluation.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8",
    )
    print(f"Saved adapter and evaluations in {args.output}", flush=True)


if __name__ == "__main__":
    main()
